package api

import (
	"context"
	"crypto/subtle"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qymlxin/VibeOne/services/delivery/internal/catalog"
	"github.com/qymlxin/VibeOne/services/delivery/internal/config"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
	"github.com/qymlxin/VibeOne/services/delivery/internal/reviewassist"
)

// Serialize low-frequency grant changes with privileged admissions. These
// locks are transaction-local. Normal work and reads remain independent.
func lockGrants(ctx context.Context, tx pgx.Tx, project string) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(86577117,hashtext($1))`, project)
	return err
}
func (s *Server) reviewPolicy(project string) reviewassist.Policy {
	p := s.Policy.Projects[project]
	return reviewassist.Policy{Project: project, Origin: s.origin.String(), Engines: p.Engines, DailyLimit: p.DailyLimit, Members: p.Members}
}
func requireReview(ctx context.Context, tx pgx.Tx, project string) error {
	enabled, err := catalog.Granted(ctx, tx, project, "review.assist")
	if err != nil {
		return err
	}
	if !enabled {
		return domain.Fail(403, "plugin_disabled", "项目未启用辅助评审插件")
	}
	return nil
}
func (s *Server) applyReview(ctx context.Context, tx pgx.Tx, scope domain.Scope, raw []byte) (domain.Result, error) {
	if err := lockGrants(ctx, tx, scope.Project); err != nil {
		return domain.Result{}, err
	}
	if err := requireReview(ctx, tx, scope.Project); err != nil {
		return domain.Result{}, err
	}
	return reviewassist.Apply(ctx, tx, scope, raw, s.reviewPolicy(scope.Project))
}
func (s *Server) runnerRoutes(register func(string, handler)) {
	register("GET /api/projects/{project}/requirements/{id}/assistance", s.scoped(s.assistance))
	for _, op := range []string{"check", "poll", "heartbeat", "finish"} {
		method := "POST"
		if op == "check" {
			method = "GET"
		}
		register(method+" /api/runners/{project}/"+op, func(w http.ResponseWriter, r *http.Request) (any, error) {
			p := s.Policy.Projects[r.PathValue("project")]
			token := bearer(r)
			if p == nil || token == "" || len(p.Engines) == 0 || subtle.ConstantTimeCompare(key(token), p.Runner[:]) != 1 {
				return nil, domain.Fail(401, "invalid_credential", "执行器凭据无效")
			}
			var raw []byte
			if op != "check" {
				var err error
				raw, err = body(w, r, 512<<10, false)
				if err != nil {
					return nil, err
				}
			}
			policy := s.reviewPolicy(p.ID)
			ctx := r.Context()
			var value any
			err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
				output, events, err := reviewassist.Machine(ctx, tx, policy, op, raw)
				if err != nil {
					return err
				}
				value = output
				return s.reviewEvents(ctx, tx, p.ID, events)
			})
			return value, err
		})
	}
}
func (s *Server) assistance(_ http.ResponseWriter, r *http.Request, scope domain.Scope) (any, error) {
	ctx := r.Context()
	var view any
	err := pgx.BeginTxFunc(ctx, s.DB, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		if err := requireReview(ctx, tx, scope.Project); err != nil {
			return err
		}
		var err error
		view, err = reviewassist.View(ctx, tx, scope, s.reviewPolicy(scope.Project), r.PathValue("id"))
		return err
	})
	return view, err
}
func (s *Server) reviewEvents(ctx context.Context, tx pgx.Tx, project string, events []domain.Result) error {
	actor := domain.Member{ID: "sdk-runner", Name: "只读评审执行器"}
	for _, e := range events {
		if err := s.record(ctx, tx, project, actor, e); err != nil {
			return err
		}
	}
	return nil
}

// CleanReviews also covers a project whose runner credentials have been revoked.
// Check the partial expiry index before contending for the project lock.
func CleanReviews(ctx context.Context, pool *pgxpool.Pool, policy *config.Policy) {
	s := Server{DB: pool, Policy: policy}
	tick := time.NewTicker(15 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if err := s.sweep(ctx); err != nil && ctx.Err() == nil {
				log.Printf("review cleanup failed (%T)", err)
			}
		}
	}
}
func (s *Server) sweep(ctx context.Context) error {
	rows, err := s.DB.Query(ctx, `SELECT DISTINCT project FROM vo_review_runs WHERE expires_at<=now() AND project=ANY($1)`, s.Policy.Order)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, id := range ids {
		if err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
			events, err := reviewassist.Sweep(ctx, tx, id)
			if err != nil {
				return err
			}
			return s.reviewEvents(ctx, tx, id, events)
		}); err != nil {
			return err
		}
	}
	return nil
}
