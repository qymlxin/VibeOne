package api

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
	"net"
	"net/http"
	"strings"
)

func bearer(r *http.Request) string {
	prefix, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(prefix, "Bearer") || len(token) < 32 {
		return ""
	}
	return token
}
func key(token string) []byte { digest := sha256.Sum256([]byte(token)); return digest[:] }
func (s *Server) browserToken(r *http.Request) string {
	if c, err := r.Cookie(s.cookie); err == nil {
		return c.Value
	}
	return ""
}
func (s *Server) identify(r *http.Request, check bool) (string, string, error) {
	if r.Header.Get("Authorization") != "" {
		return s.Policy.Credentials[sha256.Sum256([]byte(bearer(r)))], "", nil
	}
	token := s.browserToken(r)
	if token == "" {
		return "", "", nil
	}
	var user, rev string
	var credential []byte
	err := s.DB.QueryRow(r.Context(), `SELECT member,revision,credential FROM vo_sessions WHERE digest=$1 AND expires>now()`, key(token)).Scan(&user, &rev, &credential)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", nil
	}
	if err != nil {
		return "", "", err
	}
	if len(credential) != 32 || s.Policy.Credentials[[32]byte(credential)] != user {
		return "", "", nil
	}
	if check && rev != r.Header.Get("X-VibeOne-Session") {
		return "", "", domain.Fail(401, "session_changed", "登录状态已更新，请重新核对账号")
	}
	return user, rev, nil
}

func (s *Server) describe(id, revision string) object {
	projects := []object{}
	var user any
	if id != "" {
		for _, project := range s.Policy.Order {
			p := s.Policy.Projects[project]
			if _, ok := p.Member(id); ok {
				user = object{"id": id, "name": s.Policy.Names[id]}
				projects = append(projects, object{"id": project, "name": p.Name})
			}
		}
	}
	v := object{"projects": projects, "user": user, "login": object{"key": true}, "demo": false}
	if revision != "" {
		v["sessionRevision"] = revision
	}
	return v
}
func (s *Server) set(w http.ResponseWriter, value string, ttl int) {
	http.SetCookie(w, &http.Cookie{Name: s.cookie, Value: value, Path: "/", HttpOnly: true, Secure: s.origin.Scheme == "https", SameSite: http.SameSiteStrictMode, MaxAge: ttl})
}
func (s *Server) session(w http.ResponseWriter, r *http.Request) (any, error) {
	ctx := r.Context()
	if r.Method == "GET" || r.Method == "HEAD" {
		id, rev, err := s.identify(r, false)
		return s.describe(id, rev), err
	}
	if r.Header.Get("Authorization") != "" {
		return nil, domain.Fail(400, "invalid_input", "请使用浏览器会话")
	}
	old := s.browserToken(r)
	if r.Method == "DELETE" {
		if _, _, err := s.identify(r, true); err != nil {
			return nil, err
		}
		if _, err := s.DB.Exec(ctx, "DELETE FROM vo_sessions WHERE digest=$1", key(old)); err != nil {
			return nil, err
		}
		s.set(w, "", -1)
		return s.describe("", ""), nil
	}
	raw, err := body(w, r, 8192, true)
	if err != nil {
		return nil, err
	}
	var data map[string]string
	if json.Unmarshal(raw, &data) != nil || len(data) != 1 || data["token"] == "" {
		return nil, domain.Fail(400, "invalid_input", "请输入访问密钥")
	}
	digest := sha256.Sum256([]byte(strings.TrimSpace(data["token"])))
	id := s.Policy.Credentials[digest]
	bucket := "user/" + id
	if id == "" {
		remote, _, _ := net.SplitHostPort(r.RemoteAddr)
		bucket = "ip/" + remote
	}
	// PostgreSQL is the clock and rate authority across all API replicas.
	var hits int
	err = s.DB.QueryRow(ctx, `INSERT INTO vo_login_attempts AS a(bucket,window_start,hits) VALUES($1,now(),1)
 ON CONFLICT(bucket) DO UPDATE SET
 hits=CASE WHEN a.window_start < now()-interval '1 minute' THEN 1 ELSE a.hits+1 END,
 window_start=CASE WHEN a.window_start < now()-interval '1 minute' THEN now() ELSE a.window_start END
 RETURNING hits`, bucket).Scan(&hits)
	if err != nil {
		return nil, err
	}
	if hits > 12 {
		return nil, domain.Fail(429, "too_many", "请求过于频繁，请稍后重试")
	}
	value, rev := rand.Text(), rand.Text()
	session := s.describe(id, rev)
	if session["user"] == nil {
		return nil, domain.Fail(401, "unauthorized", "访问密钥无效或未分配项目")
	}
	err = pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "DELETE FROM vo_sessions WHERE digest=$1 OR expires<=now()", key(old)); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "DELETE FROM vo_login_attempts WHERE window_start < now()-interval '1 day'"); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO vo_sessions(digest,member,credential,revision,expires) VALUES($1,$2,$3,$4,now()+interval '8 hours')`, key(value), id, digest[:], rev)
		return err
	})
	if err != nil {
		return nil, err
	}
	s.set(w, value, 28800)
	return session, nil
}

type projectHandler func(http.ResponseWriter, *http.Request, domain.Scope) (any, error)

func (s *Server) scoped(fn projectHandler) handler {
	return func(w http.ResponseWriter, r *http.Request) (any, error) {
		id, _, err := s.identify(r, true)
		if err != nil {
			return nil, err
		}
		if id == "" {
			return nil, domain.Fail(401, "unauthorized", "请重新登录")
		}
		p := s.Policy.Projects[r.PathValue("project")]
		if p != nil {
			if member, ok := p.Member(id); ok {
				return fn(w, r, domain.Scope{Project: p.ID, Member: member, Members: p.Members})
			}
		}
		return nil, domain.Fail(403, "forbidden", "没有此项目的访问权限")
	}
}
