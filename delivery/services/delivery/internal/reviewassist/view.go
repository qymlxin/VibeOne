package reviewassist

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

type requester struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type card struct {
	ID         string     `json:"id"`
	Engine     string     `json:"engine"`
	Role       string     `json:"role"`
	Revision   int        `json:"revision"`
	Status     string     `json:"status"`
	Requester  requester  `json:"requester"`
	CreatedAt  time.Time  `json:"createdAt"`
	StartedAt  *time.Time `json:"startedAt,omitempty"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
	CanCancel  bool       `json:"canCancel"`
	Summary    string     `json:"summary,omitempty"`
	Error      string     `json:"error,omitempty"`
	Steps      []step     `json:"steps"`
}
type panel struct {
	Requirement string   `json:"requirement"`
	Version     int      `json:"version"`
	Engines     []string `json:"engines"`
	Remaining   int      `json:"remaining"`
	DailyLimit  int      `json:"dailyLimit"`
	CanQueue    bool     `json:"canQueue"`
	Runs        []card   `json:"runs"`
}

// View returns a bounded read model with no worker secrets, source paths or
// user instructions. Unrelated developers cannot read another's suggestions.
func View(ctx context.Context, tx pgx.Tx, scope domain.Scope, p Policy, requirement string) (any, error) {
	if !p.valid() || p.Project != scope.Project {
		return nil, disabled
	}
	if !p.accepts(requirement) {
		return nil, invalid
	}
	out := panel{Requirement: requirement, Engines: []string{}, Runs: []card{}}
	var stage string
	var now time.Time
	err := tx.QueryRow(ctx, `SELECT (body->>'version')::integer,body->>'stage',clock_timestamp()
 FROM vo_requirements WHERE project=$1 AND id=$2`, p.Project, requirement).Scan(&out.Version, &stage, &now)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.Fail(404, "not_found", "未找到需求")
	}
	if err != nil {
		return nil, err
	}
	m := scope.Member
	if !m.Allowed("reviewer", "developer") || !p.eligible(m.ID) {
		return out, nil
	}
	out.DailyLimit = p.DailyLimit
	var engines []string
	err = tx.QueryRow(ctx, `SELECT engines FROM vo_review_hosts WHERE project=$1 AND seen_at>$2`, p.Project, now.Add(-40*time.Second)).Scan(&engines)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	for _, e := range p.Engines {
		if slices.Contains(engines, e) {
			out.Engines = append(out.Engines, e)
		}
	}
	started, pending, err := capacity(ctx, tx, p, now)
	if err != nil {
		return nil, err
	}
	out.Remaining = max(0, p.DailyLimit-started-pending)
	out.CanQueue = (stage == "review" || stage == "codeReview") && pending < 20 && out.Remaining > 0 && len(out.Engines) > 0
	rows, err := tx.Query(ctx, `SELECT id::text,engine,revision,status,requester,requester_name,created_at,
 started_at,finished_at,expires_at,summary,error,steps FROM vo_review_runs
 WHERE project=$1 AND requirement=$2 ORDER BY ordinal DESC LIMIT 10`, p.Project, requirement)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		r := card{Role: "reviewer"}
		var expires *time.Time
		if err := rows.Scan(&r.ID, &r.Engine, &r.Revision, &r.Status, &r.Requester.ID, &r.Requester.Name, &r.CreatedAt,
			&r.StartedAt, &r.FinishedAt, &expires, &r.Summary, &r.Error, &r.Steps); err != nil {
			return nil, err
		}
		if expires != nil {
			out.CanQueue = false
			if expires.After(now) {
				r.CanCancel = r.Status != "cancelling" && (r.Requester.ID == m.ID || m.Allowed("admin"))
			} else {
				r.Status, r.Error, r.FinishedAt = "interrupted", "interrupted", expires
			}
		}
		if !m.Allowed("reviewer") && r.Requester.ID != m.ID {
			r.Steps = []step{}
			r.Summary, r.Error = "", ""
		}
		out.Runs = append(out.Runs, r)
	}
	return out, rows.Err()
}
