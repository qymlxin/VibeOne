package host

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"slices"
)

// All children and the caller's single receipt share the same locked transaction.
func (t txProject) dispatch(ctx context.Context, u user, s session, f fields, kind string) (string, error) {
	text := f.str("text")
	if !label(text, 32000) {
		return "", invalid
	}
	var ids []string
	if kind == "turn.send" {
		if !f.allowed("type", "id", "text", "agentId") || f["agentId"] != nil && f["agentId"][0] != '"' {
			return "", invalid
		}
		id := f.str("agentId")
		if id == "" {
			id = s.AgentIDs[0]
		}
		ids = []string{id}
	} else if !f.allowed("type", "id", "text", "agentIds") || json.Unmarshal(f["agentIds"], &ids) != nil {
		return "", invalid
	}
	if !unique(ids, 8, validAgent) {
		return "", invalid
	}
	if s.Archived {
		return "", conflict
	}
	for _, id := range ids {
		if !slices.Contains(s.AgentIDs, id) {
			return "", conflict
		}
	}
	if s.Queued+len(ids) > 20 {
		return "", full
	}
	var batch string
	for i, agent := range ids {
		var id string
		err := t.QueryRow(ctx, `INSERT INTO chat_turns(project,session,seq,author,prompt,agent,status,created,updated)
         VALUES($1,$2,$3,$4,$5,$6,'queued',$7,$7) RETURNING id`, t.project, s.ID, s.TurnCount+i+1, u.Name, text, agent, t.now).Scan(&id)
		if err != nil {
			return "", err
		}
		if i == 0 {
			batch = id
		}
		if _, err = t.Exec(ctx, `INSERT INTO chat_turn_meta(project,turn,actor,batch,position,total)
        VALUES($1,$2,$3,$4,$5,$6)`, t.project, id, u.ID, batch, i+1, len(ids)); err != nil {
			return "", err
		}
	}
	_, err := t.Exec(ctx, `UPDATE chat_sessions SET turns=turns+$3,queued=queued+$3,updated=$4
          WHERE project=$1 AND id=$2`, t.project, s.ID, len(ids), t.now)
	return batch, err
}

func (t txProject) revise(ctx context.Context, actor, id string, f fields) error {
	previous, text := f.str("previous"), f.str("text")
	if !uuid.MatchString(id) || !f.allowed("type", "id", "previous", "text") || !label(previous, 32000) || !label(text, 32000) {
		return invalid
	}
	var session string
	var owned, allowed bool
	err := t.QueryRow(ctx, `SELECT q.session,coalesce(m.actor=$3,false),coalesce(q.status='queued' AND q.prompt=$4 AND m.total=1,false)
       FROM chat_turns q LEFT JOIN chat_turn_meta m ON m.project=q.project AND m.turn=q.id
       WHERE q.project=$1 AND q.id=$2`, t.project, id, actor, previous).Scan(&session, &owned, &allowed)
	if errors.Is(err, pgx.ErrNoRows) {
		return missing
	}
	if err != nil {
		return err
	}
	if !owned {
		return forbidden
	}
	if !allowed {
		return conflict
	}
	if _, err = t.Exec(ctx, "UPDATE chat_turns SET prompt=$3,updated=$4 WHERE project=$1 AND id=$2", t.project, id, text, t.now); err != nil {
		return err
	}
	_, err = t.Exec(ctx, "UPDATE chat_sessions SET updated=$3 WHERE project=$1 AND id=$2", t.project, session, t.now)
	return err
}
