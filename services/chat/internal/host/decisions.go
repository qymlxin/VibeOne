package host

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
)

func (t txProject) retire(ctx context.Context, turn string) error {
	_, err := t.Exec(ctx, `UPDATE chat_tool_requests SET state='cancelled',updated=$3,prompt=NULL,response=NULL
   WHERE project=$1 AND turn=$2 AND prompt IS NOT NULL`, t.project, turn, t.now)
	return err
}

// Observe only after verifying the lease, project and execution instance.
// Never reissue a delivery, even if the node lost the HTTP response.
func (t txProject) observe(ctx context.Context, turn string, raw json.RawMessage) (object, error) {
	var prompt fields
	if json.Unmarshal(raw, &prompt) != nil || !validPrompt(prompt) {
		return nil, invalid
	}
	id := prompt.str("id")
	var prior string
	var live, matching, expired bool
	var body *string
	err := t.QueryRow(ctx, `SELECT turn,prompt IS NOT NULL,coalesce(prompt::jsonb=$3::jsonb,false),expires<=$4,response
        FROM chat_tool_requests WHERE project=$1 AND id=$2`, t.project, id, raw, t.now).Scan(&prior, &live, &matching, &expired, &body)
	if err == nil {
		if prior != turn || live && !matching {
			return nil, conflict
		}
		if !live {
			return object{"id": id, "allow": false}, nil
		}
		if expired {
			_, err = t.Exec(ctx, `UPDATE chat_tool_requests SET state='expired',prompt=NULL,response=NULL,updated=$3
            WHERE project=$1 AND id=$2`, t.project, id, t.now)
			return object{"id": id, "allow": false}, err
		}
		if body == nil {
			return nil, nil
		}
		var answer object
		if err = json.Unmarshal([]byte(*body), &answer); err != nil {
			return nil, err
		}
		_, err = t.Exec(ctx, "UPDATE chat_tool_requests SET prompt=NULL,response=NULL WHERE project=$1 AND id=$2", t.project, id)
		return answer, err
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	tag, err := t.Exec(ctx, `INSERT INTO chat_tool_requests(project,id,turn,session,actor,tool,expires,updated,state,prompt)
 SELECT q.project,$3,q.id,q.session,m.actor,$4,$5,$6,'pending',$7 FROM chat_turns q
 JOIN chat_agents a ON a.project=q.project AND a.id=q.agent
 JOIN chat_turn_meta m ON m.project=q.project AND m.turn=q.id
 WHERE q.project=$1 AND q.id=$2 AND q.status='running' AND a.engine='claude'
 AND (SELECT count(*) FROM chat_tool_requests WHERE project=$1 AND turn=$2)<64
 ON CONFLICT DO NOTHING`, t.project, turn, id, prompt.str("tool"), t.now+180000, t.now, string(raw))
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, conflict
	}
	return nil, nil
}

func (t txProject) respond(ctx context.Context, actor, turn string, f fields) error {
	id := f.str("requestId")
	allow, err := f.flag("allow")
	if err != nil || !uuid.MatchString(id) || !uuid.MatchString(turn) || !f.allowed("type", "id", "requestId", "allow", "answers") {
		return invalid
	}
	var owner, doc string
	err = t.QueryRow(ctx, `SELECT r.actor,r.prompt FROM chat_tool_requests r JOIN chat_turns q
  ON q.project=r.project AND q.id=r.turn
  WHERE r.project=$1 AND r.id=$2 AND r.turn=$3 AND r.state='pending' AND r.expires>$4
  AND q.status='running' AND q.expires>clock_timestamp()`, t.project, id, turn, t.now).Scan(&owner, &doc)
	if errors.Is(err, pgx.ErrNoRows) {
		return conflict
	}
	if err != nil {
		return err
	}
	if actor != owner {
		return forbidden
	}
	var request fields
	if err = json.Unmarshal([]byte(doc), &request); err != nil {
		return err
	}
	result, err := decision(request, allow, f["answers"])
	if err != nil {
		return err
	}
	raw, err := json.Marshal(result)
	if err != nil {
		return err
	}
	state := "denied"
	if allow {
		state = "allowed"
	}
	tag, err := t.Exec(ctx, `UPDATE chat_tool_requests SET state=$3,response=$4,updated=$5
   WHERE project=$1 AND id=$2 AND state='pending' AND expires>`+nowMS, t.project, id, state, string(raw), t.now)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return conflict
	}
	return nil
}

func (t txProject) inbox(ctx context.Context, actor string) (object, error) {
	var now int64
	if err := t.QueryRow(ctx, "SELECT "+nowMS).Scan(&now); err != nil {
		return nil, err
	}
	rows, err := t.Query(ctx, `SELECT id,turn,session,expires,tool,state,updated,prompt FROM chat_tool_requests
   WHERE project=$1 AND actor=$2 ORDER BY updated DESC,id LIMIT 21`, t.project, actor)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items, recent := []object{}, []object{}
	for rows.Next() {
		var id, turn, sid, tool, state string
		var expires, updated int64
		var prompt *string
		if err = rows.Scan(&id, &turn, &sid, &expires, &tool, &state, &updated, &prompt); err != nil {
			return nil, err
		}
		if prompt != nil && expires <= now {
			state = "expired"
			updated = expires
		}
		if state == "pending" && prompt != nil {
			items = append(items, object{"turnId": turn, "sessionId": sid, "expiresAt": expires, "request": json.RawMessage(*prompt)})
		} else if len(recent) < 20 {
			recent = append(recent, object{"id": id, "turnId": turn, "sessionId": sid, "tool": tool, "state": state, "updatedAt": updated})
		}
	}
	return object{"now": now, "items": items, "recent": recent}, rows.Err()
}
