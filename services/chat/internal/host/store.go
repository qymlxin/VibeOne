package host

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed decisions.sql
var decisionSchema string

//go:embed dispatch.sql
var dispatchSchema string

//go:embed node_options.sql
var nodeOptionsSchema string

//go:embed records.sql
var recordSchema string

//go:embed schema.sql
var schema string

func migrate(ctx context.Context, db *pgxpool.Pool, c config) error {
	return pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(8223061001); CREATE TABLE IF NOT EXISTS chat_migrations(version int PRIMARY KEY)"); err != nil {
			return err
		}
		var version int
		if err := tx.QueryRow(ctx, "SELECT coalesce(max(version),0) FROM chat_migrations").Scan(&version); err != nil {
			return err
		}
		if version > 1 {
			return errors.New("unsupported chat schema")
		}
		if version == 0 {
			if _, err := tx.Exec(ctx, schema+"\nINSERT INTO chat_migrations VALUES(1)"); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, dispatchSchema+"\n"+decisionSchema+"\n"+nodeOptionsSchema+"\n"+recordSchema); err != nil {
			return err
		}
		for _, p := range c.Projects {
			if _, err := tx.Exec(ctx, "INSERT INTO chat_projects(project) VALUES ($1) ON CONFLICT DO NOTHING", p.ID); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, "INSERT INTO chat_agents(project,id,name,role,engine) VALUES ($1,'steward','管家','项目协调','codex') ON CONFLICT (project,id) DO NOTHING", p.ID); err != nil {
				return err
			}
		}
		return nil
	})
}

const nowMS = "floor(extract(epoch FROM clock_timestamp())*1000)::bigint"

type txProject struct {
	pgx.Tx
	project string
	now     int64
}

func lock(ctx context.Context, tx pgx.Tx, p string) (txProject, error) {
	t := txProject{Tx: tx, project: p}
	// Acquire before reading time so blocked writers never revive expired claims.
	var project string
	if err := tx.QueryRow(ctx, "SELECT project FROM chat_projects WHERE project=$1 FOR UPDATE", p).Scan(&project); err != nil {
		return t, err
	}
	if err := tx.QueryRow(ctx, "SELECT "+nowMS).Scan(&t.now); err != nil {
		return t, err
	}
	_, err := t.Exec(ctx, `WITH interrupted AS (
  UPDATE chat_turns SET status='interrupted',lease=NULL,instance=NULL,expires=NULL,error='offline',updated=$2
  WHERE project=$1 AND expires<=clock_timestamp() RETURNING session,id),
  retired AS (
  UPDATE chat_tool_requests SET state='cancelled',updated=$2,prompt=NULL,response=NULL
  WHERE project=$1 AND prompt IS NOT NULL AND turn IN (SELECT id FROM interrupted))
  UPDATE chat_sessions SET active=false,paused=true,updated=$2 WHERE project=$1 AND id IN (SELECT session FROM interrupted)`, p, t.now)
	return t, err
}

func (s *Server) recover(ctx context.Context, project string) error {
	rows, err := s.db.Query(ctx, `SELECT project FROM chat_turns WHERE expires<=statement_timestamp() AND ($1='' OR project=$1) LIMIT 128`, project)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, p := range list {
		if err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error { _, e := lock(ctx, tx, p); return e }); err != nil {
			return err
		}
	}
	return nil
}

type agent struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Role   string `json:"role"`
	Engine string `json:"engine"`
	Fixed  bool   `json:"fixed"`
}

type session struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	AgentIDs  []string `json:"agentIds"`
	Pinned    bool     `json:"pinned"`
	Archived  bool     `json:"archived"`
	Paused    bool     `json:"paused"`
	UpdatedAt int64    `json:"updatedAt"`
	TurnCount int      `json:"turnCount"`
	Queued    int      `json:"queued"`
	Active    bool     `json:"active"`
}

type turn struct {
	ID        string          `json:"id"`
	Seq       int             `json:"seq"`
	Text      string          `json:"text"`
	AgentID   string          `json:"agentId"`
	Author    string          `json:"author"`
	Status    string          `json:"status"`
	Answer    string          `json:"answer"`
	Steps     json.RawMessage `json:"steps"`
	CreatedAt int64           `json:"createdAt"`
	UpdatedAt int64           `json:"updatedAt"`
	Error     string          `json:"error,omitempty"`
	Dispatch  json.RawMessage `json:"dispatch,omitempty"`
	Usage     json.RawMessage `json:"usage,omitempty"`
}

const sessionSelect = "SELECT id,title,agents,pinned,archived,paused,updated,turns,queued,active FROM chat_sessions WHERE project=$1"

func (t txProject) session(ctx context.Context, id string) (session, error) {
	var s session
	err := t.QueryRow(ctx, sessionSelect+" AND id=$2", t.project, id).Scan(&s.ID, &s.Title, &s.AgentIDs, &s.Pinned, &s.Archived, &s.Paused, &s.UpdatedAt, &s.TurnCount, &s.Queued, &s.Active)
	if errors.Is(err, pgx.ErrNoRows) {
		return s, missing
	}
	return s, err
}

func collect[T any](ctx context.Context, t txProject, sql string, params ...any) ([]T, error) {
	rows, err := t.Query(ctx, sql, params...)
	if err != nil {
		return nil, err
	}
	result, err := pgx.CollectRows(rows, pgx.RowToStructByPos[T])
	if result == nil {
		result = []T{}
	}
	return result, err
}

func (t txProject) space(ctx context.Context, runnerConfigured bool) (object, error) {
	agents, err := collect[agent](ctx, t, "SELECT id,name,role,engine,id='steward' FROM chat_agents WHERE project=$1 ORDER BY ordinal", t.project)
	if err != nil {
		return nil, err
	}
	sessions, err := collect[session](ctx, t, sessionSelect+" ORDER BY updated DESC,ordinal DESC", t.project)
	if err != nil {
		return nil, err
	}
	engines, inputs := []string{}, []string{}
	if runnerConfigured {
		var effort, jpeg bool
		err = t.QueryRow(ctx, `SELECT CASE WHEN n.seen_at>statement_timestamp()-interval '45 seconds'
 THEN n.engines ELSE '{}' END,coalesce(i.effort,false),coalesce(i.jpeg,false)
 FROM chat_projects n LEFT JOIN chat_node_inputs i USING (project,instance,seen_at)
 WHERE n.project=$1`, t.project).Scan(&engines, &effort, &jpeg)
		if err != nil {
			return nil, err
		}
		if len(engines) > 0 {
			if effort {
				inputs = append(inputs, "effort")
			}
			if jpeg {
				inputs = append(inputs, "jpeg")
			}
		}
	}
	return object{"agents": agents, "sessions": sessions, "engines": engines, "inputs": inputs}, nil
}

func (t txProject) page(ctx context.Context, id string, before int64, limit int) (object, error) {
	s, err := t.session(ctx, id)
	if err != nil {
		return nil, err
	}
	turns, err := collect[turn](ctx, t, `SELECT id,seq,prompt,agent,author,status,answer,steps,created,updated,error,
 CASE WHEN m.total>1 OR m.image_count>0 OR m.effort<>'' THEN
 jsonb_strip_nulls(jsonb_build_object('id',m.batch,'index',m.position,'total',m.total,
                                   'images',m.image_count,'effort',NULLIF(m.effort,''))) END,
 usage FROM chat_turns t LEFT JOIN chat_turn_meta m ON m.project=t.project AND m.turn=t.id
 WHERE t.project=$1 AND session=$2 AND seq<$3::bigint ORDER BY seq DESC LIMIT $4`, t.project, id, before, limit+1)
	if err != nil {
		return nil, err
	}
	more := len(turns) > limit
	if more {
		turns = turns[:limit]
	}
	slices.Reverse(turns)
	return object{"session": s, "turns": turns, "hasMore": more}, nil
}
