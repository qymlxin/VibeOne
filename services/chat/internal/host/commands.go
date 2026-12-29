package host

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func (t txProject) command(ctx context.Context, u user, role, key string, raw []byte, f fields) (object, error) {
	kind := f.str("type")
	adminOnly := strings.HasPrefix(kind, "agent.") || kind == "team.create" || kind == "session.delete"
	if role == "viewer" || adminOnly && role != "admin" {
		return nil, forbidden
	}
	digest := sha256.Sum256(raw)
	var prior []byte
	var id string
	err := t.QueryRow(ctx, "SELECT digest,result FROM chat_receipts WHERE project=$1 AND actor=$2 AND key=$3", t.project, u.ID, key).Scan(&prior, &id)
	if err == nil {
		if !bytes.Equal(prior, digest[:]) {
			return nil, conflict
		}
		return object{"id": id}, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	id, err = t.apply(ctx, u, f, kind)
	if err != nil {
		var pe *pgconn.PgError
		if errors.As(err, &pe) && (pe.Code == "23505" || pe.Code == "23503") {
			return nil, conflict
		}
		return nil, err
	}
	_, err = t.Exec(ctx, "INSERT INTO chat_receipts(project,actor,key,digest,result) VALUES($1,$2,$3,$4,$5)", t.project, u.ID, key, digest[:], id)
	return object{"id": id}, err
}

func validAgent(id string) bool { return id == "steward" || uuid.MatchString(id) }

func (t txProject) requireAgents(ctx context.Context, ids []string) error {
	var count int
	if err := t.QueryRow(ctx, "SELECT count(*) FROM chat_agents WHERE project=$1 AND id=ANY($2)", t.project, ids).Scan(&count); err != nil {
		return err
	}
	if count != len(ids) {
		return conflict
	}
	return nil
}

// The project row is locked through the receipt write. Order is significant:
// turn.send selects the first member when no explicit agent is requested.
func (t txProject) changeMembers(ctx context.Context, id string, f fields) error {
	var previous, ids []string
	if !uuid.MatchString(id) || !f.allowed("type", "id", "previous", "agentIds") ||
		json.Unmarshal(f["previous"], &previous) != nil || !unique(previous, 8, validAgent) ||
		json.Unmarshal(f["agentIds"], &ids) != nil || !unique(ids, 8, validAgent) {
		return invalid
	}
	s, err := t.session(ctx, id)
	if err != nil {
		return err
	}
	if s.Archived || s.Active || s.Queued != 0 || !slices.Equal(s.AgentIDs, previous) {
		return conflict
	}
	if err := t.requireAgents(ctx, ids); err != nil {
		return err
	}
	if slices.Equal(previous, ids) {
		return nil
	}
	var removed []string
	for _, id := range previous {
		if !slices.Contains(ids, id) {
			removed = append(removed, id)
		}
	}
	if len(removed) > 0 {
		var history bool
		if err := t.QueryRow(ctx, `SELECT EXISTS (SELECT FROM chat_turns
 WHERE project=$1 AND session=$2 AND agent=ANY($3))`, t.project, s.ID, removed).Scan(&history); err != nil {
			return err
		}
		if history {
			return conflict
		}
	}
	_, err = t.Exec(ctx, "UPDATE chat_sessions SET agents=$3, updated=$4 WHERE project=$1 AND id=$2", t.project, s.ID, ids, t.now)
	return err
}

func (t txProject) clearQueue(ctx context.Context, id string, f fields) error {
	count, err := strconv.ParseUint(string(f["turnCount"]), 10, 31)
	if err != nil || !uuid.MatchString(id) || !f.allowed("type", "id", "turnCount") {
		return invalid
	}
	s, err := t.session(ctx, id)
	if err != nil {
		return err
	}
	if s.Archived || int(count) != s.TurnCount {
		return conflict
	}
	if s.Queued == 0 {
		return nil
	}
	// Match the projected count to the rows actually cancelled. A mismatch
	// fails the transaction, including the command receipt.
	tag, err := t.Exec(ctx, `WITH cancelled AS (
 UPDATE chat_turns SET status='cancelled', updated=$3
 WHERE project=$1 AND session=$2 AND status='queued' RETURNING 1)
 UPDATE chat_sessions SET queued=0, updated=$3
 WHERE project=$1 AND id=$2 AND queued=(SELECT count(*) FROM cancelled)`, t.project, s.ID, t.now)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return conflict
	}
	return nil
}

func validAgentFields(f fields) bool {
	return label(f.str("name"), 64) && label(f.str("role"), 2048) && engine(f.str("engine"))
}
func (t txProject) addAgent(ctx context.Context, f fields) (string, error) {
	var id string
	err := t.QueryRow(ctx, "INSERT INTO chat_agents(project,id,name,role,engine) VALUES($1,gen_random_uuid()::text,$2,$3,$4) RETURNING id", t.project, strings.TrimSpace(f.str("name")), strings.TrimSpace(f.str("role")), f.str("engine")).Scan(&id)
	return id, err
}
func (t txProject) addSession(ctx context.Context, title string, ids []string) (string, error) {
	var id string
	err := t.QueryRow(ctx, "INSERT INTO chat_sessions(project,title,agents,updated) VALUES($1,$2,$3,$4) RETURNING id", t.project, title, ids, t.now).Scan(&id)
	return id, err
}
func (t txProject) createTeam(ctx context.Context, f fields, title string) (string, error) {
	var members []fields
	if !f.allowed("type", "title", "members") || !label(f.str("title"), 240) || json.Unmarshal(f["members"], &members) != nil || len(members) < 2 || len(members) > 8 {
		return "", invalid
	}
	for _, m := range members {
		if !m.allowed("name", "role", "engine") || !validAgentFields(m) {
			return "", invalid
		}
	}
	// t is the same project transaction that will write the receipt. Never
	// resolve duplicate names to existing agents or commit a partial roster.
	ids := make([]string, 0, len(members))
	for _, m := range members {
		id, err := t.addAgent(ctx, m)
		if err != nil {
			return "", err
		}
		ids = append(ids, id)
	}
	return t.addSession(ctx, title, ids)
}

func (t txProject) apply(ctx context.Context, u user, f fields, kind string) (string, error) {
	id, p := f.str("id"), t.project
	name, role, title := strings.TrimSpace(f.str("name")), strings.TrimSpace(f.str("role")), strings.TrimSpace(f.str("title"))
	var err error
	switch kind {
	case "record.save":
		return t.saveRecord(ctx, f)
	case "agent.create":
		if !f.allowed("type", "name", "role", "engine") || !validAgentFields(f) {
			return "", invalid
		}
		return t.addAgent(ctx, f)
	case "team.create":
		return t.createTeam(ctx, f, title)
	case "agent.edit", "agent.remove":
		if !validAgent(id) {
			return "", invalid
		}
		if id == "steward" {
			return "", conflict
		}
		edit := kind == "agent.edit"
		if edit && (!f.allowed("type", "id", "name", "role") || !label(f.str("name"), 64) || !label(f.str("role"), 2048)) || !edit && !f.allowed("type", "id") {
			return "", invalid
		}
		var busy bool
		if err = t.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM chat_sessions WHERE project=$1 AND agents @> ARRAY[$2]::text[] AND (active OR NOT $3))", p, id, edit).Scan(&busy); err != nil {
			return "", err
		}
		if busy {
			return "", conflict
		}
		var result pgconn.CommandTag
		if edit {
			result, err = t.Exec(ctx, "UPDATE chat_agents SET name=$3,role=$4 WHERE project=$1 AND id=$2", p, id, name, role)
		} else {
			result, err = t.Exec(ctx, "DELETE FROM chat_agents WHERE project=$1 AND id=$2", p, id)
		}
		if err == nil && result.RowsAffected() != 1 {
			return "", missing
		}
	case "session.create":
		var ids []string
		if !f.allowed("type", "title", "agentIds") || !label(f.str("title"), 240) || json.Unmarshal(f["agentIds"], &ids) != nil || !unique(ids, 8, validAgent) {
			return "", invalid
		}
		if err = t.requireAgents(ctx, ids); err != nil {
			return "", err
		}
		return t.addSession(ctx, title, ids)
	case "turn.respond":
		err = t.respond(ctx, u.ID, id, f)
	case "turn.revise":
		err = t.revise(ctx, u.ID, id, f)
	case "turn.cancel":
		if !f.allowed("type", "id") || !uuid.MatchString(id) {
			return "", invalid
		}
		var status, sid string
		err = t.QueryRow(ctx, "SELECT session,status FROM chat_turns WHERE project=$1 AND id=$2", p, id).Scan(&sid, &status)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", missing
		}
		if err != nil {
			return "", err
		}
		if status == "running" {
			if err = t.retire(ctx, id); err != nil {
				return "", err
			}
		}
		queued := status == "queued"
		if !queued && status != "running" {
			return "", conflict
		}
		_, err = t.Exec(ctx, `UPDATE chat_turns SET status=CASE WHEN $4 THEN 'cancelled' ELSE 'cancelling' END,updated=$3 WHERE project=$1 AND id=$2`, p, id, t.now, queued)
		if err == nil {
			_, err = t.Exec(ctx, `UPDATE chat_sessions SET queued=queued-$4::bool::int,paused=paused OR NOT $4,updated=$3 WHERE project=$1 AND id=$2`, p, sid, t.now, queued)
		}
	case "session.members":
		err = t.changeMembers(ctx, id, f)
	case "session.order":
		err = t.order(ctx, id, f)
	case "session.clear":
		err = t.clearQueue(ctx, id, f)
	case "session.delete":
		err = t.deleteArchive(ctx, id, f)
	case "session.rename", "session.reset", "session.pin", "session.archive", "session.pause", "turn.send", "turn.dispatch":
		if !uuid.MatchString(id) {
			return "", invalid
		}
		s, e := t.session(ctx, id)
		if e != nil {
			return "", e
		}
		// Advance the review timestamp even if two archive operations share
		// a millisecond. An earlier confirmation must stay invalid.
		switch kind {
		case "session.rename":
			if !f.allowed("type", "title", "id") || !label(f.str("title"), 240) {
				return "", invalid
			}
			_, err = t.Exec(ctx, "UPDATE chat_sessions SET title=$3,updated=greatest(updated+1,$4) WHERE project=$1 AND id=$2", p, id, title, t.now)
		case "session.reset":
			if !f.allowed("type", "id") {
				return "", invalid
			}
			if s.Active || s.Queued > 0 {
				return "", conflict
			}
			if _, err = t.Exec(ctx, "DELETE FROM chat_contexts WHERE project=$1 AND session=$2", p, id); err == nil {
				_, err = t.Exec(ctx, "UPDATE chat_sessions SET updated=greatest(updated+1,$3) WHERE project=$1 AND id=$2", p, id, t.now)
			}
		case "turn.send", "turn.dispatch":
			return t.dispatch(ctx, u, s, f, kind)
		default:
			v, e := f.flag("value")
			if !f.allowed("type", "id", "value") || e != nil {
				return "", invalid
			}
			if kind == "session.archive" && v && (s.Active || s.Queued > 0) {
				return "", conflict
			}
			col := map[string]string{"session.pin": "pinned", "session.pause": "paused", "session.archive": "archived"}[kind]
			_, err = t.Exec(ctx, "UPDATE chat_sessions SET "+col+"=$3,updated=greatest(updated+1,$4) WHERE project=$1 AND id=$2", p, id, v, t.now)
		}
	default:
		return "", invalid
	}
	return id, err
}
