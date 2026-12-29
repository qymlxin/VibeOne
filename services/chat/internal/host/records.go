package host

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
)

var recordCollection = regexp.MustCompile("^[a-z][a-z0-9_-]{0,31}$")

type projectRecord struct {
	ID        string `json:"id"`
	Revision  string `json:"revision"`
	UpdatedAt int64  `json:"updatedAt"`
	Value     string `json:"value"`
}

func (t txProject) records(ctx context.Context, collection string) (object, error) {
	if !recordCollection.MatchString(collection) {
		return nil, invalid
	}
	items, err := collect[projectRecord](ctx, t, `SELECT id::text,revision::text,updated,value
 FROM chat_project_records WHERE project=$1 AND collection=$2 ORDER BY updated DESC,chat_project_records.id`, t.project, collection)
	return object{"items": items}, err
}

func recordUUID(s string) bool {
	return uuid.MatchString(s) && s == strings.ToLower(s)
}

func (t txProject) saveRecord(ctx context.Context, f fields) (string, error) {
	collection, id, value := f.str("collection"), f.str("id"), f.str("value")
	// A missing or non-string previous must never be interpreted as creation.
	var previous *string
	if !f.allowed("type", "collection", "id", "previous", "value") ||
		!recordCollection.MatchString(collection) || !recordUUID(id) ||
		json.Unmarshal(f["previous"], &previous) != nil || previous == nil ||
		*previous != "" && !recordUUID(*previous) ||
		strings.TrimSpace(value) == "" || strings.ContainsRune(value, 0) {
		return "", invalid
	}
	if len(value) > 24*1024 {
		return "", tooLarge
	}
	// lock() holds this project's row through receipt insertion, across replicas.
	// Only other values consume capacity when replacing an existing record.
	var current string
	var count, used int
	err := t.QueryRow(ctx, `SELECT coalesce(max(revision::text) FILTER (WHERE collection=$2 AND id=$3),''),
 count(*), coalesce(sum(octet_length(value)) FILTER (WHERE collection<>$2 OR id<>$3),0)
 FROM chat_project_records WHERE project=$1`, t.project, collection, id).Scan(&current, &count, &used)
	if err != nil {
		return "", err
	}
	if *previous != current {
		return "", conflict
	}
	if current == "" && count >= 512 || used+len(value) > 4*1024*1024 {
		return "", tooLarge
	}
	var revision string
	err = t.QueryRow(ctx, `INSERT INTO chat_project_records(project,collection,id,revision,updated,value)
 VALUES($1,$2,$3,gen_random_uuid(),$4,$5)
 ON CONFLICT (project,collection,id) DO UPDATE SET
 revision=excluded.revision,updated=excluded.updated,value=excluded.value
 RETURNING revision::text`, t.project, collection, id, t.now, value).Scan(&revision)
	return revision, err
}
