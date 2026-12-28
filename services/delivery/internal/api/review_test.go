//go:build unix

package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qymlxin/VibeOne/services/delivery/internal/catalog"
	"github.com/qymlxin/VibeOne/services/delivery/internal/config"
)

const (
	runnerPath   = "/api/runners/VO/"
	reviewPath   = basePath + "/requirements/VO-1/assistance"
	commandPath  = basePath + "/commands"
	pollBody     = `{"instance":"worker-1","engines":["codex","claude"],"readOnly":true}`
	queueBody    = `{"type":"run.queue","id":"VO-1","version":5,"role":"reviewer","engine":"claude","instruction":"private-instruction"}`
	disableBody  = `{"type":"plugin.disable","id":"test.review","generation":1}`
	decisionBody = `{"type":"review.decide","id":"VO-1","version":5,"outcome":"approve","reason":"独立评审"}`
)

type reviewCluster struct {
	*testing.T
	nodes [2]http.Handler
	db    *pgxpool.Pool
}

func newReviewCluster(t *testing.T) *reviewCluster {
	t.Helper()
	_, pool := serverPair(t)
	raw := strings.Replace(policyJSON, `"intakeKey":`, `"runner":{"key":"VO_RUNNER","engines":["codex","claude"],"dailyLimit":5},"intakeKey":`, 1)
	raw = strings.Replace(raw, `"users":[`, `"users":[{"id":"QA","name":"审查","key":"VO_QA"},{"id":"DEV","name":"开发","key":"VO_DEV"},`, 1)
	raw = strings.Replace(raw, `"members":[`, `"members":[{"id":"QA","roles":["reviewer"]},{"id":"DEV","roles":["developer"]},`, 1)
	p, err := config.Parse([]byte(raw), credential, false)
	if err != nil {
		t.Fatal(err)
	}
	other, err := pgxpool.NewWithConfig(t.Context(), pool.Config())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(other.Close)
	l := &reviewCluster{T: t, db: pool}
	for i, db := range []*pgxpool.Pool{pool, other} {
		l.nodes[i], err = New(db, p, origin, nil, 64)
		if err != nil {
			t.Fatal(err)
		}
	}
	// Use normal versioned commands to enter review on alternating nodes.
	for i, raw := range []string{
		`{"type":"requirement.create","items":[],"value":{"title":"导出","description":"项目范围","priority":1,"owner":"PM","criteria":["可核对"]}}`,
		`{"type":"requirement.confirm","id":"VO-1","version":1}`,
		`{"type":"design.save","id":"VO-1","version":2,"value":{"solution":"手动检查","validation":"逐项核实","risks":"版本可能不一致"}}`,
		`{"type":"task.save","id":"VO-1","version":3,"value":{"title":"导出清单","role":"developer","owner":"DEV","dependencies":[]}}`,
		`{"type":"review.submit","id":"VO-1","version":4}`,
	} {
		l.command(i%2, raw, "VO_PM", fmt.Sprintf("prepare-%d", i), 200)
	}
	return l
}

// Never include the response body in failures. Poll responses contain live leases.
func (l *reviewCluster) request(node int, method, path, raw, token, key string, status int) object {
	l.Helper()
	response := call(l.nodes[node], method, path, raw, token, key)
	var body object
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		l.Fatalf("%s %s: invalid JSON, status %d", method, path, response.Code)
	}
	if response.Code != status {
		l.Fatalf("%s %s: got %d (%v), want %d", method, path, response.Code, body["code"], status)
	}
	return body
}
func (l *reviewCluster) command(node int, raw, token, key string, status int) object {
	l.Helper()
	return l.request(node, "POST", commandPath, raw, token, key, status)
}
func (l *reviewCluster) machine(node int, op, raw string, status int) object {
	l.Helper()
	return l.request(node, "POST", runnerPath+op, raw, "VO_RUNNER", "", status)
}
func (l *reviewCluster) install() {
	l.Helper()
	dir := l.TempDir()
	for name, text := range map[string]string{
		"app.mjs":     `export default {apiVersion:"0.1", activate(ctx) {ctx.panels.register("review",() => "评审")}}`,
		"plugin.json": `{"id":"test.review","name":"辅助评审","version":"1.0.0","app":"app.mjs","permissions":["workspace.read","review.assist"],"panels":[{"id":"review","title":"评审"}]}`,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0600); err != nil {
			l.Fatal(err)
		}
	}
	digest, err := catalog.Stage(l.Context(), l.db, dir)
	if err != nil {
		l.Fatal(err)
	}
	install := fmt.Sprintf(`{"type":"plugin.install","id":"test.review","generation":0,"permissions":["workspace.read","review.assist"],"config":{},"digest":%q}`, digest)
	l.command(1, install, "VO_READ", "reader-install", 403)
	l.command(1, strings.Replace(install, `,"review.assist"`, "", 1), "VO_PM", "missing-grant", 403)
	l.command(0, install, "VO_PM", "install-review", 200)
}
func (l *reviewCluster) expectEvents(typ string, n int) {
	l.Helper()
	var actual int
	err := l.db.QueryRow(l.Context(), `SELECT count(*) FROM vo_audit WHERE project='VO' AND type=$1 AND requirement='VO-1'`, typ).Scan(&actual)
	if err != nil || actual != n {
		l.Fatalf("audit %s: %d, want %d, err=%v", typ, actual, n, err)
	}
}

func receiptFor(job object, finish bool) string {
	v := object{"id": job["id"], "lease": job["lease"], "steps": []object{{"tag": "read", "text": "private-file"}}}
	if finish {
		v["completion"] = object{"status": "succeeded", "result": object{
			"summary": "private-suggestion", "checkpoint": object{"base": strings.Repeat("a", 40), "tree": strings.Repeat("b", 40), "files": 0},
			"changes": []string{}, "usage": object{"input": 100, "output": 12},
		}}
	}
	raw, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(raw)
}

func TestDistributedReviewHTTP(t *testing.T) {
	l := newReviewCluster(t)
	for _, key := range []string{"", "VO_PM", "VO_IN", "VO_READ"} {
		l.request(0, "GET", runnerPath+"check", "", key, "", 401)
		status := 401
		if key == "" {
			status = 403
		} // The outer same-origin guard runs before unauthenticated writes.
		l.request(1, "POST", runnerPath+"poll", pollBody, key, "", status)
	}
	l.request(1, "GET", "/api/runners/ALT/check", "", "VO_RUNNER", "", 401)
	l.request(1, "GET", reviewPath, "", "VO_RUNNER", "", 401)
	l.command(0, queueBody, "VO_RUNNER", "not-a-user", 401)
	check := l.request(0, "GET", runnerPath+"check", "", "VO_RUNNER", "", 200)
	if len(check) != 5 || check["format"] != "io.vibeone.worker-access.v1" || check["origin"] != origin || check["project"] != "VO" || check["readOnly"] != true || len(check["engines"].([]any)) != 2 {
		t.Fatal("check contract")
	}
	l.command(0, queueBody, "VO_QA", "no-plugin", 403)
	l.request(1, "GET", reviewPath, "", "VO_PM", "", 403)
	l.install()
	// A policy probe must not make a worker eligible.
	l.command(1, queueBody, "VO_QA", "probe-only", 503)
	l.machine(0, "poll", strings.Replace(pollBody, "true", "false", 1), 409)
	if l.machine(1, "poll", pollBody, 200) != nil {
		t.Fatal("expected JSON null before admission")
	}
	l.command(0, queueBody, "VO_READ", "viewer-request", 403)
	l.command(1, strings.Replace(queueBody, "reviewer", "developer", 1), "VO_QA", "invalid-role", 400)
	id := l.command(1, queueBody, "VO_QA", "same-request", 200)["id"]
	if id == nil || l.command(0, queueBody, "VO_QA", "same-request", 200)["id"] != id {
		t.Fatal("cross-node replay returned a different run")
	}
	l.command(1, queueBody+" ", "VO_QA", "same-request", 409)
	l.command(0, decisionBody, "VO_QA", "approve-active", 409)
	l.command(0, disableBody, "VO_PM", "disable-at-queue", 409)
	l.expectEvents("run.queued", 1)

	// Concurrent requests with a single instance ID may yield only one lease.
	var wg sync.WaitGroup
	jobs := make(chan object, 10)
	for i := range 10 {
		wg.Go(func() {
			res := call(l.nodes[i%2], "POST", runnerPath+"poll", pollBody, "VO_RUNNER", "")
			var job object
			if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &job) != nil {
				t.Errorf("poll: %d", res.Code)
				return
			}
			if job != nil {
				jobs <- job
			}
		})
	}
	wg.Wait()
	if len(jobs) != 1 {
		t.Fatalf("issued %d leases", len(jobs))
	}
	job := <-jobs
	if job["id"] != id || job["project"] != "VO" || job["requirement"] != "VO-1" || job["role"] != "reviewer" || job["engine"] != "claude" || !strings.Contains(job["prompt"].(string), "private-instruction") {
		t.Fatal("work order contract")
	}
	l.expectEvents("run.started", 1)
	beat, receipt := receiptFor(job, false), receiptFor(job, true)
	l.request(1, "POST", runnerPath+"finish", receipt, "VO_PM", "", 401)
	l.machine(0, "heartbeat", strings.Replace(beat, job["lease"].(string), strings.Repeat("z", 43), 1), 409)
	if l.machine(1, "heartbeat", beat, 200)["cancel"] != false {
		t.Fatal("unexpected cancellation")
	}
	l.command(0, strings.Replace(disableBody, "disable", "uninstall", 1), "VO_PM", "uninstall-in-flight", 409)
	if l.machine(0, "finish", receipt, 200)["status"] != "succeeded" {
		t.Fatal("receipt was not recorded")
	}
	l.machine(1, "finish", receipt, 409)
	l.machine(0, "heartbeat", beat, 409)
	l.expectEvents("run.succeeded", 1)
	for _, key := range []string{"VO_PM", "VO_QA", "VO_DEV", "VO_READ"} {
		view := l.request(1, "GET", reviewPath, "", key, "", 200)
		summary := key == "VO_PM" || key == "VO_QA"
		if key == "VO_READ" && (view["canQueue"] != false || len(view["runs"].([]any)) != 0) {
			t.Fatal("viewer saw private history")
		}
		b, _ := json.Marshal(view)
		if strings.Contains(string(b), "private-suggestion") != summary || strings.Contains(string(b), "private-file") || strings.Contains(string(b), "private-instruction") || strings.Contains(string(b), job["lease"].(string)) {
			t.Fatal("incorrect review privacy")
		}
	}
	for _, path := range []string{"/queue?kind=audit", "/requirements/VO-1", "/workspace"} {
		response := call(l.nodes[0], "GET", basePath+path, "", "VO_READ", "")
		if response.Code != 200 || strings.Contains(response.Body.String(), "private-") || strings.Contains(response.Body.String(), job["lease"].(string)) {
			t.Fatal("private data in general projections")
		}
	}
	// A successful suggestion is advisory only. The submitter still cannot approve.
	l.command(1, decisionBody, "VO_PM", "self-decision", 403)
	l.command(0, disableBody, "VO_PM", "disable-after-complete", 200)
	l.request(1, "GET", reviewPath, "", "VO_QA", "", 403)
	l.command(1, queueBody, "VO_QA", "disabled-review", 403)
	l.command(1, decisionBody, "VO_QA", "approve-active", 200)
}

func TestDistributedReviewCancelAndCleanup(t *testing.T) {
	l := newReviewCluster(t)
	l.install()
	l.machine(0, "poll", pollBody, 200)
	queued := l.command(0, queueBody, "VO_QA", "start-queued", 200)
	cancel := fmt.Sprintf(`{"type":"run.cancel","id":%q}`, queued["id"])
	l.command(1, cancel, "VO_DEV", "cancel-other", 409)
	l.command(1, cancel, "VO_QA", "cancel-queued", 200)
	if l.machine(0, "poll", pollBody, 200) != nil {
		t.Fatal("cancelled work was claimed")
	}

	l.command(1, queueBody, "VO_QA", "start-active", 200)
	job := l.machine(0, "poll", pollBody, 200)
	cancel = fmt.Sprintf(`{"type":"run.cancel","id":%q}`, job["id"])
	l.command(1, cancel, "VO_PM", "cancel-active", 200)
	l.command(0, disableBody, "VO_PM", "disable-cancelling", 409)
	if l.machine(0, "heartbeat", receiptFor(job, false), 200)["cancel"] != true {
		t.Fatal("did not request cancellation")
	}
	if l.machine(1, "finish", receiptFor(job, true), 200)["status"] != "cancelled" {
		t.Fatal("late success won over cancellation")
	}
	l.expectEvents("run.cancel", 2)
	l.expectEvents("run.cancelled", 1)
	l.expectEvents("run.succeeded", 0)

	l.command(0, queueBody, "VO_QA", "start-expiring", 200)
	expiring := l.machine(1, "poll", pollBody, 200)
	if _, err := l.db.Exec(t.Context(), `UPDATE vo_review_runs SET expires_at=clock_timestamp()-interval '1 second' WHERE project='VO' AND id=$1`, expiring["id"]); err != nil {
		t.Fatal(err)
	}
	l.machine(0, "finish", receiptFor(expiring, true), 409)
	// The periodic cleaner must keep working after machine credentials are removed.
	revoked, err := config.Parse([]byte(policyJSON), credential, false)
	if err != nil {
		t.Fatal(err)
	}
	cleaner := Server{DB: l.db, Policy: revoked}
	for range 2 {
		if err = cleaner.sweep(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	l.expectEvents("run.interrupted", 1)
	var erased bool
	if err = l.db.QueryRow(t.Context(), `SELECT lease IS NULL AND expires_at IS NULL AND status='interrupted' AND instruction='' AND summary='' FROM vo_review_runs WHERE project='VO' AND id=$1`, expiring["id"]).Scan(&erased); err != nil || !erased {
		t.Fatal("expiry did not erase private state")
	}
	l.command(1, disableBody, "VO_PM", "disable-cancelling", 200)
	l.command(0, decisionBody, "VO_QA", "approve-after-expiry", 200)
}

// Closing the last review panel and admitting a job are serialized across
// replicas. Either ordering is valid as long as the job isn't stranded.
func TestDistributedReviewAdmissionRace(t *testing.T) {
	l := newReviewCluster(t)
	l.install()
	l.machine(0, "poll", pollBody, 200)
	start := make(chan struct{})
	type outcome struct {
		status int
		id     any
	}
	results := make(chan outcome, 2)
	for i, raw := range []string{disableBody, queueBody} {
		go func() {
			<-start
			response := call(l.nodes[i], "POST", commandPath, raw, []string{"VO_PM", "VO_QA"}[i], "review-race")
			var result object
			if json.Unmarshal(response.Body.Bytes(), &result) != nil {
				t.Error("invalid command reply")
			}
			results <- outcome{response.Code, result["id"]}
		}()
	}
	close(start)
	a, b := <-results, <-results
	if a.status != 200 {
		a, b = b, a
	}
	if a.status != 200 {
		t.Fatalf("neither command succeeded: %d and %d", a.status, b.status)
	}
	if a.id == "test.review" {
		if b.status != 403 {
			t.Fatal("job admitted after revocation")
		}
		l.expectEvents("run.queued", 0)
		l.request(0, "GET", reviewPath, "", "VO_QA", "", 403)
	} else {
		if b.status != 409 {
			t.Fatal("disabled plugin with admitted job")
		}
		l.expectEvents("run.queued", 1)
		l.request(1, "GET", reviewPath, "", "VO_QA", "", 200)
		l.command(0, fmt.Sprintf(`{"type":"run.cancel","id":%q}`, a.id), "VO_QA", "cancel-after-race", 200)
	}
}
