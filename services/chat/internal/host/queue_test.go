package host

import (
	"strings"
	"sync"
	"testing"
)

func concurrent(a, b *Server, n int, fn func(*Server, int) response) []response {
	results := make([]response, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			h := a
			if i%2 == 0 {
				h = b
			}
			results[i] = fn(h, i)
		})
	}
	wg.Wait()
	return results
}

func TestConcurrentAdmissionAndPagination(t *testing.T) {
	a, b, _ := servers(t)
	id := create(t, a)
	key := ID()
	body := object{"type": "turn.send", "id": id, "text": "First"}
	var first string
	for _, r := range concurrent(a, b, 32, func(h *Server, _ int) response { return request(h, "MEMBER", commands, key, body) }) {
		got := r.expect(t, 200)["id"].(string)
		if first != "" && got != first {
			t.Fatal("multiple receipts for one command")
		}
		first = got
	}
	admitted := 1
	for _, r := range concurrent(a, b, 48, func(h *Server, _ int) response { return request(h, "ADMIN", commands, ID(), body) }) {
		switch r.status {
		case 200:
			admitted++
		case 429:
			r.expect(t, 429)
		default:
			t.Fatalf("unexpected admission status %d", r.status)
		}
	}
	if admitted != 20 {
		t.Fatalf("admitted %d", admitted)
	}
	page := base + "sessions/" + id
	out := call(t, b, "VIEWER", page+"?limit=7&before=19", nil, 200)
	turns := out["turns"].([]any)
	if out["hasMore"] != true || out["session"].(object)["turnCount"] != float64(20) || len(turns) != 7 {
		t.Fatal("projection mismatch")
	}
	for i, v := range turns {
		if v.(object)["seq"] != float64(i+12) {
			t.Fatal("wrong turn order")
		}
	}
	for _, q := range []string{"?limit=0", "?limit=101", "?limit=1&limit=2", "?ignored=1", "?before=-1"} {
		call(t, a, "VIEWER", page+q, nil, 400)
	}
	call(t, a, "ADMIN", commands, object{"type": "session.archive", "id": id, "value": true}, 409)
	call(t, b, "ADMIN", commands, object{"type": "session.reset", "id": id}, 409)
	claimed := 0
	var active object
	for _, r := range concurrent(a, b, 24, func(h *Server, _ int) response {
		return request(h, "NODE", nodePath+"poll", "", object{"instance": "n", "engines": []string{"codex"}})
	}) {
		if v := r.expect(t, 200); v != nil {
			claimed++
			active = v
		}
	}
	if claimed != 1 || active["id"] != first {
		t.Fatal("exclusive FIFO claim violated")
	}
	call(t, a, "NODE", nodePath+"poll", object{"instance": "other", "engines": []string{"codex"}}, 409)
	state := call(t, b, "VIEWER", page, nil, 200)["session"].(object)
	if state["active"] != true || state["queued"] != float64(19) {
		t.Fatal("wrong lease projection")
	}
	command(t, a, object{"type": "turn.cancel", "id": first})
	heartbeat := object{"id": first, "lease": active["lease"]}
	if call(t, b, "NODE", nodePath+"heartbeat", heartbeat, 200)["cancel"] != true {
		t.Fatal("missed cancellation")
	}
	if finish(t, b, active, "succeeded")["status"] != "cancelled" {
		t.Fatal("late success ignored cancellation")
	}
	call(t, a, "NODE", nodePath+"heartbeat", heartbeat, 409)
	if poll(t, a, "n", "codex") != nil {
		t.Fatal("cancellation did not pause")
	}
	enqueue(t, b, id, "")
	pageData := call(t, a, "MEMBER", page+"?limit=1", nil, 200)
	waiting := pageData["turns"].([]any)[0].(object)["id"]
	command(t, b, object{"type": "turn.cancel", "id": waiting})
	command(t, b, object{"type": "session.pause", "id": id, "value": false})
	next := poll(t, a, "n", "codex")
	if next == nil || next["id"] == first {
		t.Fatal("lost queue")
	}
	finish(t, b, next, "failed")
	if poll(t, a, "n", "codex") != nil {
		t.Fatal("failure did not pause queue")
	}
}

func TestContextIsolationAndReset(t *testing.T) {
	a, b, _ := servers(t)
	agent := command(t, a, object{"type": "agent.create", "name": "Claude", "engine": "claude", "role": "Writer"})
	group, personal := create(t, a, agent, "steward"), create(t, b, agent)
	claude := enqueue(t, b, group, "")
	steward := enqueue(t, a, group, "steward")
	solo := enqueue(t, b, personal, agent)
	call(t, a, "ADMIN", commands, object{"type": "agent.remove", "id": agent}, 409)
	if poll(t, b, "node", "codex") != nil {
		t.Fatal("skipped ineligible session head")
	}
	job := poll(t, a, "node", "claude", "codex")
	if job["id"] != claude || job["engine"] != "claude" || job["context"] != nil {
		t.Fatal("wrong group lead")
	}
	call(t, b, "ADMIN", commands, object{"type": "agent.edit", "id": agent, "name": "Edited", "role": "Changed"}, 409)
	heartbeat := object{"id": claude, "lease": job["lease"], "answer": "Partial", "steps": []object{{"kind": "tool", "text": "Start"}}, "context": "private.handle"}
	call(t, a, "NODE", nodePath+"heartbeat", heartbeat, 200)
	heartbeat["context"] = "different"
	call(t, b, "NODE", nodePath+"heartbeat", heartbeat, 409)
	delete(heartbeat, "context")
	delete(heartbeat, "steps")
	heartbeat["answer"] = "Longer"
	call(t, b, "NODE", nodePath+"heartbeat", heartbeat, 200)
	page := base + "sessions/" + group
	view := call(t, a, "VIEWER", page, nil, 200)
	first := view["turns"].([]any)[0].(object)
	if first["answer"] != "Longer" || len(first["steps"].([]any)) != 1 || strings.Contains(jsonText(view), "private.handle") || strings.Contains(jsonText(view), job["lease"].(string)) {
		t.Fatal("unsafe or incomplete projection")
	}
	done := object{"id": claude, "lease": job["lease"], "status": "succeeded", "steps": []object{}, "answer": "Answer", "usage": object{"input": 10, "output": 2}}
	call(t, b, "NODE", nodePath+"finish", done, 200)
	call(t, a, "NODE", nodePath+"finish", done, 409)
	if call(t, b, "MEMBER", page, nil, 200)["turns"].([]any)[0].(object)["usage"].(object)["input"] != float64(10) {
		t.Fatal("usage not persisted")
	}
	for _, id := range []string{steward, solo} {
		j := poll(t, a, "node", "codex", "claude")
		if j["id"] != id || j["context"] != nil {
			t.Fatal("context leaked into another binding")
		}
		finish(t, b, j, "succeeded")
	}
	enqueue(t, b, group, agent)
	j := poll(t, b, "node", "claude")
	if j["context"] != "private.handle" {
		t.Fatal("did not resume matching context")
	}
	finish(t, a, j, "succeeded")
	command(t, b, object{"type": "session.reset", "id": group})
	enqueue(t, a, group, agent)
	j = poll(t, b, "node", "claude")
	if j["context"] != nil {
		t.Fatal("context persisted after reset")
	}
	if len(call(t, b, "VIEWER", page, nil, 200)["turns"].([]any)) != 4 {
		t.Fatal("reset lost transcript")
	}
}

func TestRestartInterruptionAndInstanceOwnership(t *testing.T) {
	a, b, restart := servers(t)
	group := create(t, a)
	first := enqueue(t, b, group, "")
	second := enqueue(t, b, group, "")
	job := poll(t, a, "instance_a", "codex")
	heartbeat := object{"id": first, "lease": job["lease"], "context": "bound", "answer": "Partial"}
	call(t, b, "NODE", nodePath+"heartbeat", heartbeat, 200)
	a.Close()
	b.Close()
	c := restart()
	if poll(t, c, "instance_a", "codex") != nil {
		t.Fatal("restart duplicated live turn")
	}
	call(t, c, "NODE", nodePath+"heartbeat", heartbeat, 200)
	if _, e := c.db.Exec(t.Context(), "UPDATE chat_projects SET seen_at=clock_timestamp()-interval '50 seconds'"); e != nil {
		t.Fatal(e)
	}
	call(t, c, "NODE", nodePath+"poll", object{"instance": "instance_b", "engines": []string{"codex"}}, 409)
	if len(call(t, c, "VIEWER", base+"space", nil, 200)["engines"].([]any)) != 0 {
		t.Fatal("advertised stale engines")
	}
	if _, e := c.db.Exec(t.Context(), "UPDATE chat_turns SET expires=clock_timestamp()-interval '1 second' WHERE lease IS NOT NULL"); e != nil {
		t.Fatal(e)
	}
	c.Close()
	d := restart()
	call(t, d, "NODE", nodePath+"heartbeat", heartbeat, 409)
	view := call(t, d, "VIEWER", base+"sessions/"+group, nil, 200)
	active := view["turns"].([]any)[0].(object)
	if active["status"] != "interrupted" || active["answer"] != "Partial" || view["session"].(object)["paused"] != true {
		t.Fatal("expired turn not interrupted and retained")
	}
	command(t, d, object{"type": "session.pause", "id": group, "value": false})
	if poll(t, d, "instance_b", "codex") != nil {
		t.Fatal("wrong node inherited context")
	}
	if _, e := d.db.Exec(t.Context(), "UPDATE chat_projects SET seen_at=clock_timestamp()-interval '46 seconds'"); e != nil {
		t.Fatal(e)
	}
	next := poll(t, d, "instance_a", "codex")
	if next["id"] != second || next["context"] != "bound" {
		t.Fatal("bound context lost")
	}
	if _, e := d.db.Exec(t.Context(), "UPDATE chat_turns SET expires=clock_timestamp()-interval '1 second' WHERE lease IS NOT NULL"); e != nil {
		t.Fatal(e)
	}
	if call(t, d, "VIEWER", base+"space", nil, 200)["sessions"].([]any)[0].(object)["active"] != false {
		t.Fatal("read returned expired activity")
	}
}
