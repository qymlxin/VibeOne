// Package api serves same-origin clients and project-scoped machine endpoints.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qymlxin/VibeOne/services/delivery/internal/config"
	"github.com/qymlxin/VibeOne/services/delivery/internal/database"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

type Server struct {
	DB     *pgxpool.Pool
	Policy *config.Policy
	origin *url.URL
	cookie string
}
type handler func(http.ResponseWriter, *http.Request) (any, error)
type object = map[string]any

func New(db *pgxpool.Pool, p *config.Policy, origin string, web fs.FS, limit int) (http.Handler, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.ForceQuery || strings.Contains(origin, "#") ||
		(u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"))) || limit < 1 || limit > 4096 {
		return nil, errors.New("set VIBEONE_ORIGIN to an HTTPS origin or local HTTP origin, and bound concurrency to 1..4096")
	}
	s := &Server{DB: db, Policy: p, origin: u, cookie: "__Host-vibeone"}
	if u.Scheme == "http" {
		s.cookie = "vibeone-" + u.Port()
	}
	mux := http.NewServeMux()
	slots := make(chan struct{}, limit)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, object{"status": "ok"}) })
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()
		if database.Ready(ctx, db) != nil {
			reply(w, 503, object{"status": "unavailable"})
			return
		}
		reply(w, 200, object{"status": "ready"})
	})
	register := func(pattern string, fn handler) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			default:
				w.Header().Set("Retry-After", "1")
				reply(w, 503, object{"code": "overloaded", "message": "服务繁忙，请稍后重试"})
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
			defer cancel()
			result, err := fn(w, r.WithContext(ctx))
			if err != nil {
				var e *domain.Problem
				if !errors.As(err, &e) {
					// Payloads, credentials and SQL parameters must stay out of logs.
					log.Printf("request failed: %s (%T)", pattern, err)
					e = &domain.Problem{Status: 503, Code: "unavailable", Message: "服务暂时不可用，请稍后重试"}
				}
				reply(w, e.Status, e)
				return
			}
			reply(w, 200, result)
		})
	}
	for _, method := range []string{"GET", "POST", "DELETE"} {
		register(method+" /api/session", s.session)
	}
	base := "/api/projects/{project}"
	for path, fn := range map[string]projectHandler{
		"/workspace": s.workspace, "/queue": s.queue, "/iterations/backlog": s.queue, "/requirements/{id}": s.detail,
	} {
		register("GET "+base+path, s.scoped(fn))
	}
	register("POST "+base+"/commands", s.scoped(s.command))
	register("POST /api/hooks/{project}/{channel}", s.hook)
	s.pluginRoutes(mux, register)
	s.runnerRoutes(register)
	if web != nil {
		files := http.FileServerFS(web)
		mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
			name := strings.TrimPrefix(r.URL.Path, "/")
			if name == "" {
				name = "index.html"
			} else if !strings.HasPrefix(name, "assets/") || !fs.ValidPath(name) {
				missing(w)
				return
			}
			info, err := fs.Stat(web, name)
			if err != nil || !info.Mode().IsRegular() {
				missing(w)
				return
			}
			if strings.HasSuffix(name, ".wasm") {
				w.Header().Set("Content-Type", "application/wasm")
			}
			if name != "index.html" {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			files.ServeHTTP(w, r)
		})
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; base-uri 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; form-action 'self'")
		if r.URL.Path != "/healthz" && r.URL.Path != "/readyz" {
			host := strings.ToLower(r.Host)
			if host != strings.ToLower(u.Host) && !(u.Scheme == "https" && u.Port() == "" && host == strings.ToLower(u.Host)+":443") ||
				len(r.Header.Values("Origin")) > 1 || r.Header.Get("Origin") != "" && r.Header.Get("Origin") != origin {
				reply(w, 403, object{"code": "invalid_origin", "message": "主机或来源与服务配置不符"})
				return
			}
			if len(r.Header.Values("Authorization")) > 1 || len(r.Header.Values("X-VibeOne-Session")) > 1 || len(r.Header.Values("Idempotency-Key")) > 1 {
				reply(w, 400, object{"code": "invalid_headers", "message": "重复的身份或请求标识"})
				return
			}
			if r.Method != "GET" && r.Method != "HEAD" && !strings.HasPrefix(r.URL.Path, "/api/hooks/") &&
				(r.URL.Path == "/api/session" || bearer(r) == "") && (r.Header.Get("X-VibeOne") != "web" || r.Header.Get("Origin") != origin) {
				reply(w, 403, object{"code": "same_origin", "message": "写入需要同源验证"})
				return
			}
		}
		mux.ServeHTTP(w, r)
	}), nil
}
func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("response interrupted (%T)", err)
	}
}
func missing(w http.ResponseWriter) {
	reply(w, 404, object{"code": "not_found", "message": "未找到资源"})
}
func body(w http.ResponseWriter, r *http.Request, max int64, check bool) ([]byte, error) {
	mt, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || (mt != "application/json" && mt != "application/cloudevents+json") {
		return nil, domain.Fail(415, "content_type", "需要 JSON 请求体")
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, max))
	if err != nil {
		return nil, domain.Fail(413, "body_limit", fmt.Sprintf("请求体不能超过 %d 字节", max))
	}
	if check {
		err = domain.ValidateJSON(b)
	}
	return b, err
}
