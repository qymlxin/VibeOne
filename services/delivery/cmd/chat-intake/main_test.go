package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/qymlxin/VibeOne/services/delivery/internal/api"
	"github.com/qymlxin/VibeOne/services/delivery/internal/config"
	"github.com/qymlxin/VibeOne/services/delivery/internal/database"
)

const excerpt = `{"specversion":"1.0","type":"io.vibeone.chat.excerpt.v1","id":"31caedaa-a299-4f8e-adf0-ec131975293a","source":"urn:vibeone:chat:Studio","datacontenttype":"application/json","data":{"text":"Private excerpt"}}`

func file(t *testing.T, raw string) string {
	t.Helper()
	f := filepath.Join(t.TempDir(), "excerpt.json")
	if err := os.WriteFile(f, []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	return f
}
func invoke(t *testing.T, origin, key, source, target, confirm, f string, wantSuccess bool) string {
	t.Helper()
	args := []string{"-source", source, "-target", target}
	if confirm != "" {
		args = append(args, "-confirm", confirm)
	}
	args = append(args, f)
	var output bytes.Buffer
	err := run(t.Context(), args, func(k string) string {
		switch k {
		case "CHAT_INTAKE_ORIGIN":
			return origin
		case "CHAT_INTAKE_KEY":
			if confirm == "" {
				t.Fatal("dry run accessed key")
			}
			return key
		}
		t.Fatal("unexpected environment access")
		return ""
	}, &output)
	if (err == nil) != wantSuccess {
		t.Fatalf("unexpected command result success=%v (%T)", err == nil, err)
	}
	visible := output.String() + fmt.Sprint(err)
	if strings.Contains(visible, "Private excerpt") || strings.Contains(visible, "RESPONSE_BODY") || key != "" && strings.Contains(visible, key) {
		t.Fatal("sensitive data visible")
	}
	return output.String()
}
func previewDigest(t *testing.T, origin, source, target, path string) string {
	t.Helper()
	raw := invoke(t, origin, "", source, target, "", path, true)
	var p preview
	if json.Unmarshal([]byte(raw), &p) != nil || !p.DryRun || p.Target != target || p.Source != source || len(p.Confirmation) != 64 || p.Origin != origin || p.ID == "" {
		t.Fatal("bad preview")
	}
	return p.Confirmation
}
func TestExcerptShapeAndLimits(t *testing.T) {
	for _, invalid := range []string{
		strings.Replace(excerpt, "Private excerpt", " ", 1),
		strings.Replace(excerpt, "Private excerpt", strings.Repeat("👍", 12001), 1),
		strings.Replace(excerpt, "Studio", "studio", 1),
		strings.Replace(excerpt, "excerpt.v1", "excerpt.v2", 1),
		strings.Replace(excerpt, `"data":`, `"endpoint":"http://example.test","data":`, 1),
		strings.Replace(excerpt, `"data":`, `"dAta":`, 1),
		strings.Replace(excerpt, `"text":`, `"author":"user","text":`, 1),
		strings.Replace(excerpt, `"text":`, `"text":"old","te\u0078t":`, 1),
		strings.Replace(excerpt, "31caedaa", "invalid", 1),
		strings.Replace(excerpt, "Private excerpt", `\u0000`, 1),
	} {
		if _, _, err := convert([]byte(invalid), "Studio"); err == nil {
			t.Fatal("accepted malformed event")
		}
	}
	good := strings.Replace(excerpt, "Private excerpt", strings.Repeat("👍", 12000), 1)
	if e, n, err := convert([]byte(good), "Studio"); err != nil || n != 24000 || e.Data["author"] != "VibeOne Chat" || e.Type != "io.vibeone.intake.requested" {
		t.Fatal("invalid conversion")
	}
}
func TestConfirmationAndNoRedirects(t *testing.T) {
	var network atomic.Int32
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		network.Add(1)
		switch {
		case r.URL.Path != "/api/hooks/VO/intake":
			t.Error("unexpected request")
		case network.Load() == 1:
			http.Redirect(w, r, "/never", http.StatusTemporaryRedirect)
		default:
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"id":"RESPONSE_BODY","duplicate":false}`)
		}
	}))
	defer receiver.Close()
	key := rand.Text() + rand.Text()
	f := file(t, excerpt)
	confirmation := previewDigest(t, receiver.URL, "Studio", "VO", f)
	for _, bad := range []string{"", "https://user@example.test", "http://example.test", "https://example.test/api", "https://example.test?key=", "https://other.example.test", "https://example.test:99999"} {
		invoke(t, bad, key, "Studio", "VO", confirmation, f, false)
	}
	invoke(t, receiver.URL, key, "Studio", "VO2", confirmation, f, false)
	invoke(t, receiver.URL, key, "Other", "VO", confirmation, f, false)
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, file(t, excerpt+"\n"), false)
	invoke(t, receiver.URL, "", "Studio", "VO", confirmation, f, false)
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, file(t, strings.Repeat(" ", maxFile+1)), false)
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(f, link); err != nil {
		t.Fatal(err)
	}
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, link, false)
	if network.Load() != 0 {
		t.Fatal("network request before valid confirmation")
	}
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, f, false)
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, f, false)
	if network.Load() != 2 {
		t.Fatal("redirect or retry")
	}
}

func isolatedPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("VIBEONE_TEST_DSN")
	if dsn == "" {
		t.Skip("set VIBEONE_TEST_DSN to a disposable PostgreSQL database")
	}
	ctx := t.Context()
	base, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal("test database unavailable")
	}
	schema := "bridge_" + strings.ToLower(rand.Text())
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal("cannot isolate database")
	}
	t.Cleanup(func() {
		if _, err := base.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error("cleanup failed")
		}
		_ = base.Close(context.Background())
	})
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("bad test database configuration")
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	cfg.MaxConns = 4
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal("test database unavailable")
	}
	t.Cleanup(pool.Close)
	if err = database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	return pool
}
func TestRealIntakeDeduplicationAndAuthorization(t *testing.T) {
	pool := isolatedPool(t)
	policyJSON := `{"users":[{"id":"pm","name":"PM","key":"VO_PM"}],"projects":[{"id":"VO","name":"One","members":[{"id":"pm","roles":["admin"]}],"intakeKey":"VO_IN"},{"id":"ALT","name":"Two","members":[{"id":"pm","roles":["admin"]}],"intakeKey":"VO_ALT"}]}`
	keys := map[string]string{"VO_PM": rand.Text() + rand.Text(), "VO_IN": rand.Text() + rand.Text(), "VO_ALT": rand.Text() + rand.Text()}
	policy, err := config.Parse([]byte(policyJSON), func(name string) string { return keys[name] }, false)
	if err != nil {
		t.Fatal(err)
	}
	receiver := httptest.NewUnstartedServer(nil)
	origin := "http://" + receiver.Listener.Addr().String()
	h, err := api.New(pool, policy, origin, nil, 8)
	if err != nil {
		t.Fatal(err)
	}
	receiver.Config.Handler = h
	receiver.Start()
	defer receiver.Close()
	receipts := map[string]bool{}
	for _, item := range []struct{ source, target, key string }{{"Studio", "VO", "VO_IN"}, {"Studio", "ALT", "VO_ALT"}, {"Other", "VO", "VO_IN"}} {
		f := file(t, strings.Replace(excerpt, "Studio", item.source, 1))
		confirmation := previewDigest(t, origin, item.source, item.target, f)
		invoke(t, origin, keys["VO_PM"], item.source, item.target, confirmation, f, false)
		var id string
		for _, duplicate := range []bool{false, true} {
			result := invoke(t, origin, keys[item.key], item.source, item.target, confirmation, f, true)
			var ack receipt
			if json.Unmarshal([]byte(result), &ack) != nil || ack.Duplicate != duplicate || len(ack.ID) != 64 || duplicate && ack.ID != id {
				t.Fatal("incorrect receipt")
			}
			id = ack.ID
		}
		receipts[id] = true
	}
	var pending, audits, requirements int
	err = pool.QueryRow(t.Context(), `SELECT
  (SELECT count(*) FROM vo_intake WHERE body->>'state'='pending' AND body->>'text'='Private excerpt' AND body->>'author'='VibeOne Chat'),
  (SELECT count(*) FROM vo_audit WHERE type='intake.received'),
  (SELECT count(*) FROM vo_requirements)`).Scan(&pending, &audits, &requirements)
	if err != nil || len(receipts) != 3 || pending != 3 || audits != 3 || requirements != 0 {
		t.Fatal("unexpected delivery state")
	}
}
