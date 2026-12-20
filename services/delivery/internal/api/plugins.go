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
	return catalog.Apply(ctx, tx, scope, raw)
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
