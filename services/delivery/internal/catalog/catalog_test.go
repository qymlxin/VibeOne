//go:build unix

package catalog

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

func TestChangeShape(t *testing.T) {
	for _, raw := range []string{
		`{"type":"plugin.enable","id":"x"}`,
		`{"type":"plugin.enable","id":"x","generation":null}`,
		`{"type":"plugin.enable","id":"x","generation":-1}`,
		`{"type":"plugin.enable","id":"x","generation":2147483647}`,
		`{"type":"plugin.enable","id":"x","generation":1,"digest":""}`,
		`{"type":"plugin.enable","id":"x","generation":1,"generation":2}`,
		`{"type":"plugin.enable","id":"x","generation":1,"module":"exec"}`,
		`{"type":"plugin.configure","id":"x","generation":1,"config":null}`,
		`{"type":"plugin.configure","id":"x","generation":1,"config":{"v":1,"v":2}}`,
		`{"type":"plugin.install","id":"x","generation":0,"config":{}}`,
		`{"type":"plugin.update","id":"x","generation":0,"permissions":[],"digest":"abc","config":{}}`,
		`{"type":"plugin.stage","id":"x","generation":0}`,
	} {
		if _, err := decode([]byte(raw)); err == nil {
			t.Errorf("accepted %s", raw)
		}
	}
}

type lab struct {
	ctx  context.Context
	pool *pgxpool.Pool
	t    *testing.T
}

func testDB(t *testing.T) lab {
	t.Helper()
	dsn := os.Getenv("VIBEONE_TEST_DSN")
	if dsn == "" {
		t.Skip("VIBEONE_TEST_DSN is required for PostgreSQL tests")
	}
	ctx, stop := context.WithTimeout(t.Context(), 30*time.Second)
	t.Cleanup(stop)
	base, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = base.Close(context.Background()) })
	schema := "catalog_" + strings.ToLower(rand.Text())
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := base.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	cfg.MaxConns = 8
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, Schema); err != nil {
		t.Fatal(err)
	}
	return lab{ctx, pool, t}
}

func status(t *testing.T, err error, want int) {
	t.Helper()
	var p *domain.Problem
	if !errors.As(err, &p) || p.Status != want {
		t.Fatalf("expected %d, got %v", want, err)
	}
}

func (l lab) list(project string, admin bool) []Entry {
	l.t.Helper()
	var result []Entry
	err := pgx.BeginFunc(l.ctx, l.pool, func(tx pgx.Tx) error {
		var err error
		result, err = List(l.ctx, tx, project, admin)
		return err
	})
	if err != nil {
		l.t.Fatal(err)
	}
	if result == nil {
		l.t.Fatal("list must be an array")
	}
	return result
}

func (l lab) apply(project, role, raw string) (r domain.Result, err error) {
	scope := domain.Scope{Project: project, Member: domain.Member{ID: "admin", Roles: []string{role}}}
	err = pgx.BeginFunc(l.ctx, l.pool, func(tx pgx.Tx) error {
		var e error
		r, e = Apply(l.ctx, tx, scope, []byte(raw))
		return e
	})
	return
}

func (l lab) must(project, raw string, generation int) {
	l.t.Helper()
	res, err := l.apply(project, "admin", raw)
	if err != nil || res.ID != "demo.stats" || res.Version != generation || res.Type == "" || res.Note == "" || strings.Contains(res.Note, "PRIVATE") {
		l.t.Fatalf("unexpected %s result %+v %v", raw, res, err)
	}
}

func command(action string, gen int, fields string) string {
	return fmt.Sprintf(`{"type":"plugin.%s","generation":%d,"id":"demo.stats"%s}`, action, gen, fields)
}

func replace(action string, gen int, digest string) string {
	return command(action, gen, fmt.Sprintf(`,"digest":%q,"permissions":["workspace.read"],"config":{"title":"PRIVATE 示例"}`, digest))
}

func (l lab) race(raw string) {
	l.t.Helper()
	done := make(chan error, 8)
	gate := make(chan struct{})
	for range cap(done) {
		go func() { <-gate; _, err := l.apply("A", "admin", raw); done <- err }()
	}
	close(gate)
	count := 0
	for range cap(done) {
		err := <-done
		if err == nil {
			count++
		} else {
			status(l.t, err, 409)
		}
	}
	if count != 1 {
		l.t.Fatalf("expected 1 winner, got %d", count)
	}
}

func TestPostgresCatalog(t *testing.T) {
	l := testDB(t)
	if len(l.list("A", true)) != 0 {
		t.Fatal("nonempty catalog")
	}
	dir := bundleDir(t)
	first, err := Stage(l.ctx, l.pool, dir)
	if err != nil {
		t.Fatal(err)
	}
	if dupe, err := Stage(l.ctx, l.pool, dir); err != nil || dupe != first {
		t.Fatal("restaging same files failed", err)
	}
	item := l.list("A", true)[0]
	if item.Candidate.Digest != first || item.Generation != 0 || item.Enabled || item.Installed != nil || item.Config == nil {
		t.Fatalf("unexpected candidate %#v", item)
	}
	if len(l.list("A", false)) != 0 {
		t.Fatal("ordinary members saw candidates")
	}

	install := replace("install", 0, first)
	_, err = l.apply("A", "developer", install)
	status(t, err, 403)
	_, err = l.apply("A", "admin", strings.Replace(install, "workspace.read", "model.call", 1))
	status(t, err, 403)
	l.race(install)
	l.must("B", install, 1)
	item = l.list("A", false)[0]
	if !item.Enabled || item.Candidate != nil || item.Installed.Digest != first || item.Config["totals"] != true || item.Config["title"] != "PRIVATE 示例" {
		t.Fatalf("unexpected member view %+v", item)
	}
	if got, err := Module(l.ctx, l.pool, first); err != nil || string(got) != exampleModule {
		t.Fatalf("module not found %v", err)
	}

	app := filepath.Join(dir, moduleFile)
	if err = os.WriteFile(app, []byte("import 'remote';"+exampleModule), 0600); err != nil {
		t.Fatal(err)
	}
	_, err = Stage(l.ctx, l.pool, dir)
	status(t, err, 400)
	if l.list("A", true)[0].Candidate.Digest != first {
		t.Fatal("invalid candidate displaced existing catalog entry")
	}

	// A module-only edit creates another digest, even at the same version.
	if err = os.WriteFile(app, []byte(exampleModule+"\n// update"), 0600); err != nil {
		t.Fatal(err)
	}
	second, err := Stage(l.ctx, l.pool, dir)
	if err != nil || second == first {
		t.Fatalf("invalid stage %v", err)
	}
	item = l.list("A", true)[0]
	if item.Installed.Digest != first || item.Candidate.Digest != second {
		t.Fatalf("candidate overwrote installation %+v", item)
	}
	_, err = l.apply("C", "admin", install)
	status(t, err, 409)
	_, err = l.apply("A", "admin", strings.Replace(replace("update", 1, second), "title", "undeclared", 1))
	status(t, err, 400)
	item = l.list("A", true)[0]
	if item.Generation != 1 || item.Installed.Digest != first || !item.Enabled {
		t.Fatal("failed update changed active generation")
	}

	l.race(command("disable", 1, ""))
	if len(l.list("A", false)) != 0 {
		t.Fatal("disabled package visible")
	}
	l.must("A", replace("update", 2, second), 3)
	if len(l.list("A", false)) != 0 {
		t.Fatal("update enabled a disabled package")
	}
	l.must("A", command("configure", 3, `,"config":{"title":"改名","totals":false}`), 4)
	l.must("A", command("enable", 4, ""), 5)
	item = l.list("A", false)[0]
	if item.Installed.Digest != second || item.Config["totals"] != false || item.Config["title"] != "改名" {
		t.Fatal("wrong config")
	}
	if item = l.list("B", false)[0]; item.Generation != 1 || item.Installed.Digest != first || item.Config["totals"] != true {
		t.Fatal("changed other project")
	}

	l.must("A", command("uninstall", 5, ""), 6)
	item = l.list("A", true)[0]
	if item.Installed != nil || item.Generation != 6 || len(item.Config) != 0 || item.Enabled {
		t.Fatal("invalid tombstone")
	}
	_, err = l.apply("A", "admin", replace("install", 0, second))
	status(t, err, 409)
	l.must("A", replace("install", 6, second), 7)
	old, err := Module(l.ctx, l.pool, first)
	if err != nil || string(old) != exampleModule {
		t.Fatal("lost earlier module", err)
	}
	_, err = Module(l.ctx, l.pool, "../not-a-digest")
	status(t, err, 404)
	_, err = Module(l.ctx, l.pool, strings.Repeat("a", 64))
	status(t, err, 404)

	if _, err := l.pool.Exec(l.ctx, `UPDATE vo_app_packages SET module=$2 WHERE digest=$1`, second, []byte("altered")); err != nil {
		t.Fatal(err)
	}
	got, err := Module(l.ctx, l.pool, second)
	status(t, err, 409)
	if got != nil {
		t.Fatal("corrupt module returned")
	}
	_, err = Stage(l.ctx, l.pool, dir)
	status(t, err, 409)
}

func TestPostgresRollbackAndReapproval(t *testing.T) {
	l := testDB(t)
	dir := bundleDir(t)
	d, err := Stage(l.ctx, l.pool, dir)
	if err != nil {
		t.Fatal(err)
	}
	scope := domain.Scope{Project: "A", Member: domain.Member{ID: "admin", Roles: []string{"admin"}}}
	failure := errors.New("abort")
	err = pgx.BeginFunc(l.ctx, l.pool, func(tx pgx.Tx) error {
		_, err := Apply(l.ctx, tx, scope, []byte(replace("install", 0, d)))
		if err != nil {
			return err
		}
		return failure
	})
	if !errors.Is(err, failure) || l.list("A", true)[0].Installed != nil {
		t.Fatal("failed transaction published a package", err)
	}

	raw := strings.Replace(exampleManifest, "交付统计", "进展", 1)
	if err = os.WriteFile(filepath.Join(dir, manifestFile), []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	edited, err := Stage(l.ctx, l.pool, dir)
	if err != nil || edited == d {
		t.Fatal("manifest-only edit did not create a new identity", err)
	}
	_, err = l.apply("A", "admin", replace("install", 0, d))
	status(t, err, 409)
	l.must("A", replace("install", 0, edited), 1)
	wire, err := json.Marshal(l.list("A", false))
	if err != nil || strings.Contains(string(wire), "candidate") || strings.Contains(string(wire), "activate(ctx)") {
		t.Fatal("exposed candidate or module")
	}
}
