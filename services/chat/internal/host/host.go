// Package host provides the shared conversation API. It never loads model SDKs.
package host

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Server struct {
	db                *pgxpool.Pool
	policy            config
	devicesByProject  deviceScopes
	web               *os.Root
	origin, authority string
	slots             chan struct{}
	historySlots      chan struct{}
}

func openWeb(path string) (*os.Root, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() {
		return nil, invalid
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, invalid
	}
	current, err := root.Stat(".")
	if err != nil || !os.SameFile(info, current) {
		root.Close()
		return nil, invalid
	}
	return root, nil
}

func originHost(origin string) (string, error) {
	u, e := url.Parse(origin)
	if e != nil || u.Hostname() == "" || u.User != nil || u.Path != "" || u.String() != origin || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery {
		return "", invalid
	}
	if u.Scheme != "https" && (u.Scheme != "http" || u.Hostname() != "localhost" && !net.ParseIP(u.Hostname()).IsLoopback()) {
		return "", invalid
	}
	if u.Port() != "" {
		n, e := strconv.ParseUint(u.Port(), 10, 16)
		if e != nil || n == 0 {
			return "", invalid
		}
	}
	if strings.HasSuffix(u.Host, ":") {
		return "", invalid
	}
	return u.Host, nil
}

func Open(ctx context.Context, dsn, path, web, origin string) (*Server, error) {
	h, err := originHost(origin)
	if err != nil || dsn == "" {
		return nil, invalid
	}
	policy, err := load(path)
	if err != nil {
		return nil, err
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, invalid
	}
	cfg.MaxConns = 16
	cfg.ConnConfig.ConnectTimeout = 4 * time.Second
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "10000"
	cfg.ConnConfig.RuntimeParams["idle_in_transaction_session_timeout"] = "15000"
	var root *os.Root
	if web != "" {
		root, err = openWeb(web)
		if err != nil {
			return nil, invalid
		}
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		if root != nil {
			root.Close()
		}
		return nil, unavailable
	}
	s := &Server{db: pool, web: root, policy: policy, origin: origin, authority: h, slots: make(chan struct{}, 128)}
	s.devicesByProject = newDeviceScopes(policy, origin)
	if err = migrate(ctx, pool, policy); err == nil {
		err = migrateDevices(ctx, pool)
	}
	if err == nil {
		err = s.initLookup(ctx)
	}
	if err == nil {
		err = s.recover(ctx, "")
	}
	if err != nil {
		s.Close()
		return nil, err
	}
	return s, nil
}

func (s *Server) Close() {
	s.db.Close()
	if s.web != nil {
		s.web.Close()
	}
}
func (s *Server) Cleanup(ctx context.Context) {
	tick := time.NewTicker(10 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			sweep, cancel := context.WithTimeout(ctx, 8*time.Second)
			_ = s.recover(sweep, "")
			cancel()
		}
	}
}

func send(w http.ResponseWriter, data any, err error) {
	status := 200
	if err != nil {
		p := problemOf(err)
		status = p.Status
		data = p
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		send(w, nil, unavailable)
		return
	}
	if r.Host != s.authority || len(r.Header.Values("Origin")) > 1 || len(r.Header.Values("Origin")) == 1 && r.Header.Get("Origin") != s.origin {
		send(w, nil, forbidden)
		return
	}
	if r.URL.RawPath != "" || strings.ContainsAny(r.URL.Path, "\\\x00") || strings.Contains(r.URL.Path, "//") {
		send(w, nil, invalid)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 14*time.Second)
	defer cancel()
	if r.Method == "GET" && r.URL.Path == "/healthz" {
		send(w, object{"status": "ok"}, s.db.Ping(ctx))
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/v1/") {
		if s.web == nil {
			send(w, nil, missing)
			return
		}
		if err := s.static(w, r); err != nil {
			send(w, nil, err)
		}
		return
	}
	out, err := s.api(ctx, w, r)
	send(w, out, err)
}

func read(w http.ResponseWriter, r *http.Request) ([]byte, fields, error) {
	const limit = 2 << 20
	if r.ContentLength > limit {
		return nil, nil, tooLarge
	}
	if strings.ToLower(strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0])) != "application/json" {
		return nil, nil, invalid
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	var overflow *http.MaxBytesError
	if errors.As(err, &overflow) {
		return nil, nil, tooLarge
	}
	f := fields{}
	if err != nil || decode(body, &f) != nil {
		return nil, nil, invalid
	}
	return body, f, nil
}

func (s *Server) api(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/v1/"), "/")
	if parts[0] == "devices" || len(parts) == 3 && parts[0] == "projects" && parts[2] == "devices" {
		return s.devices(ctx, w, r, parts)
	}
	auth := r.Header.Get("Authorization")
	if len(r.Header.Values("Authorization")) != 1 || !strings.HasPrefix(auth, "Bearer ") {
		return nil, unauthorized
	}
	hash := sha256.Sum256([]byte(auth[7:]))
	user, known := s.policy.credentials[hash]
	if len(parts) == 4 && parts[0] == "me" && parts[1] == "activity" && r.Method == http.MethodGet {
		if !known {
			return nil, unauthorized
		}
		return s.activity(ctx, r, user, parts[2], parts[3])
	}
	if r.URL.Path == "/v1/me" && r.Method == "GET" {
		if !known {
			return nil, unauthorized
		}
		if r.URL.RawQuery != "" {
			return nil, invalid
		}
		projects := []object{}
		for _, p := range s.policy.Projects {
			if role := s.policy.roles[p.ID][user.ID]; role != "" {
				projects = append(projects, object{"id": p.ID, "name": p.Name, "role": role})
			}
		}
		return object{"host": "server", "user": object{"id": user.ID, "name": user.Name}, "projects": projects}, nil
	}
	resource := len(parts) == 5 && parts[0] == "projects" && parts[2] == "resources"
	if len(parts) < 3 || len(parts) > 4 && !resource || !identifier.MatchString(parts[1]) {
		return nil, missing
	}
	kind, p, op := parts[0], parts[1], parts[2]
	role := s.policy.roles[p][user.ID]
	switch kind {
	case "nodes":
		if s.policy.runners[hash] != p {
			return nil, unauthorized
		}
		if op != "poll" && op != "heartbeat" && op != "finish" {
			return nil, missing
		}
	case "projects":
		if !known {
			return nil, unauthorized
		}
		if role == "" {
			return nil, forbidden
		}
	default:
		return nil, missing
	}
	if kind == "projects" && op == "lookup" && len(parts) == 3 && r.Method == http.MethodPost {
		return s.lookup(ctx, w, r, p)
	}
	if kind == "projects" && r.Method == "GET" {
		var before int64 = 1 << 62
		limit := 40
		if op == "sessions" && len(parts) == 4 {
			if !uuid.MatchString(parts[3]) {
				return nil, invalid
			}
			q, e := url.ParseQuery(r.URL.RawQuery)
			if e != nil {
				return nil, invalid
			}
			for k, v := range q {
				if len(v) != 1 {
					return nil, invalid
				}
				n, e := strconv.ParseInt(v[0], 10, 64)
				if e != nil || n <= 0 {
					return nil, invalid
				}
				switch k {
				case "before":
					before = n
				case "limit":
					if n > 100 {
						return nil, invalid
					}
					limit = int(n)
				default:
					return nil, invalid
				}
			}
		} else if resource {
			if parts[3] == "inbox" && role == "viewer" {
				return nil, forbidden
			}
			if r.URL.RawQuery != "" || r.URL.ForceQuery || r.ContentLength != 0 || len(r.TransferEncoding) != 0 {
				return nil, invalid
			}
		} else if op != "space" || len(parts) != 3 {
			return nil, missing
		} else if r.URL.RawQuery != "" {
			return nil, invalid
		}
		if resource && parts[3] == "insights" {
			if parts[4] != "current" {
				return nil, missing
			}
			return s.historySnapshot(ctx, func(ctx context.Context, tx pgx.Tx) (object, error) {
				return (txProject{Tx: tx, project: p}).insights(ctx, len(s.policy.roles[p]), s.policy.configured[p])
			})
		}
		if err := s.recover(ctx, p); err != nil {
			return nil, err
		}
		var out any
		err := pgx.BeginTxFunc(ctx, s.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
			t := txProject{Tx: tx, project: p}
			var e error
			if resource {
				out, e = t.resource(ctx, parts[3], parts[4], user.ID)
			} else if op == "space" {
				out, e = t.space(ctx, s.policy.configured[p])
			} else {
				out, e = t.page(ctx, parts[3], before, limit)
			}
			return e
		})
		return out, err
	}
	if len(parts) != 3 || r.Method != "POST" || kind == "projects" && op != "commands" {
		return nil, missing
	}
	if r.URL.RawQuery != "" {
		return nil, invalid
	}
	key := r.Header.Get("Idempotency-Key")
	if kind == "projects" && (len(r.Header.Values("Idempotency-Key")) != 1 || !uuid.MatchString(key)) {
		return nil, invalid
	}
	raw, f, err := read(w, r)
	if err != nil {
		return nil, err
	}
	if op == "commands" && f.str("type") == "session.delete" && r.Header.Get("Origin") != s.origin {
		return nil, forbidden
	}
	var out any
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		t, e := lock(ctx, tx, p)
		if e != nil {
			return e
		}
		switch op {
		case "commands":
			out, e = t.command(ctx, user, role, key, raw, f)
		case "poll":
			out, e = t.poll(ctx, f)
		default:
			out, e = t.update(ctx, f, op == "finish")
		}
		return e
	})
	return out, err
}
