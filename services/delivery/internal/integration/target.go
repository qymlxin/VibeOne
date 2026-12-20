package integration

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Target is an installed subscription. Neither the URL nor the secret is
// accepted from an event, embedded in a delivery row, or returned on error.
type Target struct {
	ID     string   `json:"id"`
	URL    string   `json:"url"`
	Secret string   `json:"-"`
	Events []string `json:"events"`
}

var pluginID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$`)

// Keep in sync with packages/contracts/catalog.ts.
var groups = []string{"requirement", "proposal", "build", "design", "review", "task", "intake", "run", "release", "incident", "probe", "comment", "iteration"}

func ValidateTarget(t Target) error {
	invalid := errors.New("invalid subscription target")
	if !pluginID.MatchString(t.ID) || len(t.Secret) < 32 || strings.TrimSpace(t.Secret) == "" ||
		len(t.Events) == 0 || len(t.Events) > len(groups) {
		return invalid
	}
	for i, group := range t.Events {
		if !slices.Contains(groups, group) || slices.Contains(t.Events[:i], group) {
			return invalid
		}
	}
	u, err := url.Parse(t.URL)
	if err != nil || u.Hostname() == "" || u.User != nil || strings.Contains(t.URL, "#") ||
		strings.ContainsAny(t.URL, " \r\n\t\\") || strings.HasSuffix(u.Host, ":") {
		return invalid
	}
	if p := u.Port(); p != "" {
		n, err := strconv.Atoi(p)
		if err != nil || n < 1 || n > 65535 {
			return invalid
		}
	}
	loopback := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
	if u.Scheme != "https" && !(u.Scheme == "http" && loopback) {
		return invalid
	}
	return nil
}

func (t Target) revision() string {
	// Key rotation is independent of the approved destination and event groups.
	allowed := slices.Clone(t.Events)
	slices.Sort(allowed)
	data, _ := json.Marshal([]any{t.ID, t.URL, allowed})
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

// Only fields explicitly copied to notification can leave the service.
type auditEnvelope struct {
	Version string `json:"specversion"`
	ID      string `json:"id"`
	Source  string `json:"source"`
	Type    string `json:"type"`
	Time    string `json:"time"`
	Data    struct {
		Sequence    int64  `json:"seq"`
		Project     string `json:"project"`
		Type        string `json:"type"`
		Subject     string `json:"subject"`
		Requirement string `json:"requirement"`
		Actor       struct {
			ID string `json:"id"`
		} `json:"actor"`
	} `json:"data"`
}

type notification struct {
	Version     string `json:"specversion"`
	ID          string `json:"id"`
	Source      string `json:"source"`
	Type        string `json:"type"`
	Subject     string `json:"subject"`
	Time        string `json:"time"`
	ContentType string `json:"datacontenttype"`
	Data        struct {
		Actor       string `json:"actor,omitempty"`
		Requirement string `json:"requirement,omitempty"`
		Sequence    int64  `json:"sequence"`
	} `json:"data"`
}

func message(project string, event []byte, t Target) (notification, error) {
	var e auditEnvelope
	invalid := errors.New("invalid subscription event")
	if json.Unmarshal(event, &e) != nil {
		return notification{}, invalid
	}
	a := e.Data
	if project == "" || (a.Project != "" && a.Project != project) || e.Version != "1.0" || a.Sequence < 1 ||
		e.Source != "/vibeone/projects/"+project || e.ID != project+"-"+strconv.FormatInt(a.Sequence, 10) ||
		e.Type != "io.vibeone."+a.Type || a.Subject == "" {
		return notification{}, invalid
	}
	if _, err := time.Parse(time.RFC3339Nano, e.Time); err != nil {
		return notification{}, invalid
	}
	group, action, ok := strings.Cut(a.Type, ".")
	if !ok || action == "" || !slices.Contains(t.Events, group) {
		return notification{}, nil
	}
	n := notification{Version: e.Version, ID: e.ID, Source: e.Source, Type: e.Type, Subject: a.Subject, Time: e.Time, ContentType: "application/json"}
	n.Data.Sequence = a.Sequence
	n.Data.Requirement = a.Requirement
	if group != "incident" && a.Actor.ID != "channel-incident" {
		n.Data.Actor = a.Actor.ID
	}
	return n, nil
}

// Enqueue runs in the caller's audit transaction, once per approved plugin.
// Repeated enqueueing never reopens a completed job or changes its destination.
func Enqueue(ctx context.Context, tx pgx.Tx, project string, event []byte, target Target) error {
	if err := ValidateTarget(target); err != nil {
		return err
	}
	n, err := message(project, event, target)
	if err != nil || n.ID == "" {
		return err
	}
	payload, err := json.Marshal(n)
	if err != nil {
		return err
	}
	revision := target.revision()
	tag, err := tx.Exec(ctx, `INSERT INTO vo_outbox(project,plugin,id,target_sha256,event)
		VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, project, target.ID, n.ID, revision, payload)
	if err != nil || tag.RowsAffected() == 1 {
		return err
	}
	var same bool
	err = tx.QueryRow(ctx, `SELECT target_sha256=$4 AND event=$5 FROM vo_outbox
		WHERE project=$1 AND plugin=$2 AND id=$3`, project, target.ID, n.ID, revision, payload).Scan(&same)
	if err != nil {
		return err
	}
	if !same {
		return errors.New("subscription event ID already bound")
	}
	return nil
}
