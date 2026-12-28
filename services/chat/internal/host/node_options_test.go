package host

import "testing"

func TestNodeOptionsAcrossReplicasAndLeases(t *testing.T) {
	a, b, restart := servers(t)
	const path = nodePath + "poll"
	declare := func(h *Server, inputs ...string) object {
		return call(t, h, "NODE", path, object{"instance": "lab", "engines": []string{"codex"}, "inputs": inputs}, 200)
	}
	check := func(h *Server, engines, inputs string) {
		t.Helper()
		space := call(t, h, "VIEWER", base+"space", nil, 200)
		if len(space) != 4 || jsonText(space["engines"]) != engines || jsonText(space["inputs"]) != inputs {
			t.Fatalf("unexpected live options %v %v", space["engines"], space["inputs"])
		}
	}
	age := func() {
		t.Helper()
		_, err := a.db.Exec(t.Context(), `WITH aged AS (
 UPDATE chat_projects SET seen_at=clock_timestamp()-interval '46 seconds' WHERE project='VO'
 RETURNING project,seen_at)
 UPDATE chat_node_inputs i SET seen_at=n.seen_at FROM aged n WHERE i.project=n.project`)
		if err != nil {
			t.Fatal(err)
		}
	}
	check(a, "[]", "[]")
	declare(a, "jpeg", "effort")
	check(b, `["codex"]`, `["effort","jpeg"]`)
	check(restart(), `["codex"]`, `["effort","jpeg"]`)
	if got := call(t, a, "MEMBER", "/v1/projects/XX/space", nil, 200); jsonText(got["inputs"]) != "[]" {
		t.Fatal("cross-project input declarations")
	}
	for _, bad := range []any{[]string{}, []string{"jpeg", "jpeg"}, []string{"invalid"}, nil} {
		call(t, b, "NODE", path, object{"instance": "lab", "engines": []string{"codex"}, "inputs": bad}, 400)
	}
	check(a, `["codex"]`, `["effort","jpeg"]`)
	poll(t, b, "lab", "claude")
	check(a, `["claude"]`, "[]")

	id := create(t, a)
	enqueue(t, b, id, "steward")
	job := declare(a, "jpeg")
	beat := object{"id": job["id"], "lease": job["lease"]}
	if declare(b, "effort") != nil {
		t.Fatal("second lease")
	}
	check(a, `["codex"]`, `["effort"]`)
	age()
	check(b, "[]", "[]")
	call(t, b, "NODE", path, object{"instance": "another", "engines": []string{"claude"}, "inputs": []string{"jpeg"}}, 409)
	call(t, b, "NODE", nodePath+"heartbeat", beat, 200)
	check(a, `["codex"]`, `["effort"]`)
	// Simulate an older Host changing the contact marker. A heartbeat must
	// not accidentally revive support declared by a previous registration.
	if _, err := a.db.Exec(t.Context(), "UPDATE chat_projects SET seen_at=seen_at-interval '1 second' WHERE project='VO'"); err != nil {
		t.Fatal(err)
	}
	check(b, `["codex"]`, "[]")
	call(t, a, "NODE", nodePath+"heartbeat", beat, 200)
	check(b, `["codex"]`, "[]")
	declare(b, "jpeg")
	finish(t, a, job, "succeeded")
	check(b, `["codex"]`, `["jpeg"]`)
	age()
	poll(t, a, "another", "claude")
	check(b, `["claude"]`, "[]")
}

func TestNodeOptionsAreAnAtomicProjectSnapshot(t *testing.T) {
	a, b, _ := servers(t)
	for _, r := range concurrent(a, b, 24, func(h *Server, i int) response {
		engine, flag := "codex", "effort"
		if i%2 == 0 {
			engine, flag = "claude", "jpeg"
		}
		return request(h, "NODE", nodePath+"poll", "", object{"instance": "desk", "engines": []string{engine}, "inputs": []string{flag}})
	}) {
		if r.expect(t, 200) != nil {
			t.Fatal("unexpected claim")
		}
	}
	left := call(t, a, "MEMBER", base+"space", nil, 200)
	right := call(t, b, "MEMBER", base+"space", nil, 200)
	pair := jsonText([]any{left["engines"], left["inputs"]})
	if jsonText(left) != jsonText(right) || (pair != `[["codex"],["effort"]]` && pair != `[["claude"],["jpeg"]]`) {
		t.Fatal("mixed registrations")
	}
	tx, err := a.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	disabled, err := (txProject{Tx: tx, project: "VO"}).space(t.Context(), false)
	if err != nil || jsonText(disabled["engines"]) != "[]" || jsonText(disabled["inputs"]) != "[]" {
		t.Fatal("unconfigured runner advertised")
	}
}
