package api

import (
	"context"
	"github.com/jackc/pgx/v5"
	"github.com/qymlxin/VibeOne/services/delivery/internal/catalog"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
	"net/http"
	"time"
)

func applyPlugin(ctx context.Context, tx pgx.Tx, scope domain.Scope, raw []byte) (domain.Result, error) {
	if err := lockGrants(ctx, tx, scope.Project); err != nil {
		return domain.Result{}, err
	}
	result, err := catalog.Apply(ctx, tx, scope, raw)
	if err != nil {
		return result, err
	}
	// Never strand an active job without a way to inspect or cancel it.
	if result.Type == "plugin.disable" || result.Type == "plugin.uninstall" || result.Type == "plugin.update" {
		allowed, err := catalog.Granted(ctx, tx, scope.Project, "review.assist")
		if err != nil {
			return result, err
		}
		if !allowed {
			var busy bool
			if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM vo_review_runs WHERE project=$1 AND expires_at IS NOT NULL)`, scope.Project).Scan(&busy); err != nil {
				return result, err
			}
			if busy {
				return result, domain.Fail(409, "review_active", "请先取消或完成正在进行的辅助评审")
			}
		}
	}
	return result, nil
}
func (s *Server) pluginRoutes(mux *http.ServeMux, register func(string, handler)) {
	register("GET /api/projects/{project}/plugins", s.scoped(func(_ http.ResponseWriter, r *http.Request, scope domain.Scope) (any, error) {
		var rows []catalog.Entry
		err := pgx.BeginFunc(r.Context(), s.DB, func(tx pgx.Tx) error {
			var e error
			rows, e = catalog.List(r.Context(), tx, scope.Project, scope.Member.Allowed("admin"))
			return e
		})
		if rows == nil {
			rows = []catalog.Entry{}
		}
		return rows, err
	}))
	// Packages are public static code, admitted only via the operator CLI.
	// Never accept a client URL, module, path or private configuration here.
	mux.HandleFunc("GET /extensions/{digest}/app.mjs", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		code, err := catalog.Module(ctx, s.DB, r.PathValue("digest"))
		if err != nil {
			missing(w)
			return
		}
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		_, _ = w.Write(code)
	})
}
