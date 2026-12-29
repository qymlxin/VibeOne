package reviewassist

import (
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

// Exercise the checked-in worker's static access probe against the real Go
// policy response. There is no poll endpoint and the test environment contains
// no inherited credentials, package manager configuration or user Git config.
func TestWorkerProbe(t *testing.T) {
	root, err := filepath.Abs("../../../..")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(root, "node_modules", "@openai", "codex-sdk")); err != nil {
		t.Skip("install workspace dependencies for worker:probe")
	}
	for _, exe := range []string{"git", "npm", "node"} {
		if _, err = exec.LookPath(exe); err != nil {
			t.Skipf("worker:probe needs %s", exe)
		}
	}
	p := policy()
	token := rand.Text() + rand.Text()
	var checks atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/runners/VO/check" || r.Method != "GET" || r.Header.Get("Authorization") != "Bearer "+token {
			t.Error("unexpected worker request")
			w.WriteHeader(403)
			return
		}
		local := p
		local.Origin = "http://" + r.Host
		reply, events, err := Machine(r.Context(), nil, local, "check", nil)
		if err != nil || len(events) > 0 {
			t.Error("check must be side-effect free")
			w.WriteHeader(500)
			return
		}
		checks.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if err = json.NewEncoder(w).Encode(reply); err != nil {
			t.Error(err)
		}
	}))
	defer server.Close()
	home := t.TempDir()
	repo := filepath.Join(home, "source")
	if err = os.Mkdir(repo, 0700); err != nil {
		t.Fatal(err)
	}
	env := []string{"HOME=" + home, "PATH=" + os.Getenv("PATH"), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=" + os.DevNull, "npm_config_offline=true"}
	for _, args := range [][]string{{"init", "-q"}, {"-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "fixture"}} {
		cmd := exec.CommandContext(t.Context(), "git", args...)
		cmd.Dir, cmd.Env = repo, env
		if err = cmd.Run(); err != nil {
			t.Fatal("create temporary git fixture:", err)
		}
	}
	cmd := exec.CommandContext(t.Context(), "npm", "--ignore-scripts", "--silent", "run", "worker:probe")
	cmd.Dir = root
	cmd.Env = append(env, "VIBEONE_ORIGIN="+server.URL, "VIBEONE_PROJECT=VO", "VIBEONE_RUNNER_TOKEN="+token,
		"VIBEONE_REPOSITORY="+repo, "VIBEONE_CHECKOUTS="+filepath.Join(home, "checkouts"),
		"OPENAI_API_KEY=dummy-openai", "ANTHROPIC_API_KEY=dummy-anthropic")
	out, err := cmd.Output()
	if err != nil {
		t.Fatal("worker:probe failed:", err)
	}
	var report struct {
		Platform string   `json:"platform"`
		Local    string   `json:"localCheckout"`
		ReadOnly bool     `json:"readOnly"`
		Engines  []string `json:"engines"`
	}
	if checks.Load() != 1 || json.Unmarshal(out, &report) != nil || report.Platform != "verified" ||
		report.Local != "verified" || !report.ReadOnly || len(report.Engines) != 2 ||
		strings.Contains(string(out), token) || strings.Contains(string(out), "dummy-") {
		t.Fatal("unexpected worker:probe response")
	}
}
