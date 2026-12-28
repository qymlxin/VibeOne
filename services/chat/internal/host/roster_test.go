package host

import (
	"strings"
	"testing"
)

func members(id string, previous, next []string) object {
	return object{"type": "session.members", "id": id, "previous": previous, "agentIds": next}
}

func clearQueue(id string, count int) object {
	return object{"type": "session.clear", "id": id, "turnCount": count}
}

func TestRosterValidationAndRoles(t *testing.T) {
	a, b, _ := servers(t)
	id := create(t, a)
	solo := []string{"steward"}
	unchanged := members(id, solo, solo)
	empty := clearQueue(id, 0)
	for _, cmd := range []object{unchanged, empty} {
		call(t, a, "VIEWER", commands, cmd, 403)
		call(t, b, "OTHER", commands, cmd, 403)
		call(t, a, "MEMBER", "/v1/projects/XX/commands", cmd, 404)
		if call(t, b, "MEMBER", commands, cmd, 200)["id"] != id {
			t.Fatal("expected a session receipt even for a no-op")
		}
		cmd["extra"] = true
		call(t, a, "ADMIN", commands, cmd, 400)
		delete(cmd, "extra")
	}
	for _, ids := range [][]string{nil, {}, {"wrong"}, {"steward", "steward"}, {ID(), ID(), ID(), ID(), ID(), ID(), ID(), ID(), ID()}} {
		call(t, a, "MEMBER", commands, members(id, ids, solo), 400)
		call(t, b, "MEMBER", commands, members(id, solo, ids), 400)
	}
	call(t, a, "MEMBER", commands, members(id, []string{ID()}, solo), 409)
	call(t, b, "MEMBER", commands, members(id, solo, []string{ID()}), 409)
	for _, count := range []any{-1, 2147483648, "0", 1.25, false, nil} {
		call(t, a, "ADMIN", commands, object{"type": "session.clear", "id": id, "turnCount": count}, 400)
	}
	call(t, a, "ADMIN", commands, object{"type": "session.clear", "id": id}, 400)
	call(t, b, "MEMBER", commands, clearQueue(ID(), -1), 400)
	call(t, b, "MEMBER", commands, members(ID(), []string{}, solo), 400)
	call(t, b, "MEMBER", commands, clearQueue(id, 2147483647), 409)
	command(t, b, object{"type": "session.archive", "id": id, "value": true})
	call(t, a, "MEMBER", commands, unchanged, 409)
	call(t, b, "ADMIN", commands, empty, 409)
}

func TestRosterOrderHistoryAndContext(t *testing.T) {
	a, b, restart := servers(t)
	agent := command(t, a, object{"type": "agent.create", "name": "Writer", "role": "Draft", "engine": "claude"})
	id := create(t, a)
	one, two, swapped := []string{"steward"}, []string{"steward", agent}, []string{agent, "steward"}
	command(t, a, object{"type": "session.pause", "id": id, "value": true})
	key := ID()
	add := members(id, one, two)
	request(a, "MEMBER", commands, key, add).expect(t, 200)
	call(t, b, "MEMBER", commands, members(id, swapped, two), 409)
	command(t, b, members(id, two, swapped))
	request(b, "MEMBER", commands, key, add).expect(t, 200)
	request(b, "MEMBER", commands, key, members(id, one, swapped)).expect(t, 409)
	queued := command(t, a, object{"type": "turn.send", "id": id, "text": "Default"})
	call(t, b, "ADMIN", commands, members(id, swapped, two), 409)
	command(t, b, object{"type": "session.pause", "id": id, "value": false})
	job := poll(t, b, "machine", "claude", "codex")
	if job["id"] != queued || job["agentId"] != agent {
		t.Fatal("default recipient must follow the current order")
	}
	call(t, a, "MEMBER", commands, members(id, swapped, two), 409)
	call(t, a, "NODE", nodePath+"heartbeat", object{"id": queued, "lease": job["lease"], "context": "private.handle"}, 200)
	finish(t, b, job, "succeeded")
	call(t, a, "ADMIN", commands, members(id, swapped, one), 409)
	command(t, a, members(id, swapped, []string{agent}))
	command(t, b, members(id, []string{agent}, two))
	c := restart()
	enqueue(t, c, id, agent)
	resumed := poll(t, c, "machine", "claude")
	if resumed["context"] != "private.handle" {
		t.Fatal("changing other agents erased the retained member's context")
	}
	finish(t, c, resumed, "succeeded")
	enqueue(t, b, id, "steward")
	command(t, a, clearQueue(id, 3))
	call(t, b, "ADMIN", commands, members(id, two, []string{agent}), 409)
	page := call(t, c, "VIEWER", base+"sessions/"+id, nil, 200)
	if strings.Contains(jsonText(page), "private.handle") || jsonText(page["session"].(object)["agentIds"]) != jsonText(two) {
		t.Fatal("unsafe or stale session projection")
	}
}

func TestClearOnlyWaitingTurns(t *testing.T) {
	a, b, _ := servers(t)
	id, other := create(t, a), create(t, b)
	running := enqueue(t, a, id, "")
	job := poll(t, b, "machine", "codex")
	call(t, a, "NODE", nodePath+"heartbeat", object{"id": running, "lease": job["lease"], "context": "state", "answer": "Partial"}, 200)
	enqueue(t, b, other, "")
	enqueue(t, b, id, "")
	enqueue(t, a, id, "")
	call(t, b, "ADMIN", commands, clearQueue(id, 2), 409)
	key, clear := ID(), clearQueue(id, 3)
	if request(a, "MEMBER", commands, key, clear).expect(t, 200)["id"] != id {
		t.Fatal("wrong clear receipt")
	}
	page := base + "sessions/" + id
	view := call(t, b, "VIEWER", page, nil, 200)
	s := view["session"].(object)
	turns := view["turns"].([]any)
	if s["queued"] != float64(0) || s["turnCount"] != float64(3) || s["active"] != true || s["paused"] != false || len(turns) != 3 {
		t.Fatal("clear changed execution or history")
	}
	if first := turns[0].(object); first["id"] != running || first["status"] != "running" || first["answer"] != "Partial" {
		t.Fatal("clear disturbed the active turn")
	}
	for _, q := range turns[1:] {
		if q.(object)["status"] != "cancelled" {
			t.Fatal("waiting turn survived clear")
		}
	}
	last := enqueue(t, b, id, "")
	request(b, "MEMBER", commands, key, clear).expect(t, 200)
	call(t, b, "MEMBER", commands, clear, 409)
	if finish(t, b, job, "succeeded")["status"] != "succeeded" {
		t.Fatal("active claim was cancelled")
	}
	next := poll(t, b, "machine", "codex")
	if next["sessionId"] != other {
		t.Fatal("other conversation lost work")
	}
	finish(t, b, next, "succeeded")
	next = poll(t, a, "machine", "codex")
	if next["id"] != last || next["context"] != "state" {
		t.Fatal("duplicate clear cancelled a later turn or erased the context")
	}
	command(t, b, object{"type": "turn.cancel", "id": last})
	enqueue(t, b, id, "")
	command(t, a, clearQueue(id, 5))
	view = call(t, a, "VIEWER", page, nil, 200)
	s = view["session"].(object)
	if s["paused"] != true || s["active"] != true || s["queued"] != float64(0) || view["turns"].([]any)[3].(object)["status"] != "cancelling" {
		t.Fatal("clear disturbed cancellation or pause state")
	}
	finish(t, b, next, "cancelled")
}

func TestConcurrentRosterAndQueueReview(t *testing.T) {
	a, b, _ := servers(t)
	id := create(t, a)
	agent := command(t, a, object{"type": "agent.create", "name": "Writer", "role": "Draft", "engine": "codex"})
	success := 0
	for _, r := range concurrent(a, b, 16, func(h *Server, i int) response {
		ids := []string{"steward", agent}
		if i%2 == 0 {
			ids[0], ids[1] = ids[1], ids[0]
		}
		return request(h, "MEMBER", commands, ID(), members(id, []string{"steward"}, ids))
	}) {
		if r.status == 200 {
			success++
		} else {
			r.expect(t, 409)
		}
	}
	if success != 1 {
		t.Fatal("multiple updates committed against the same previous roster")
	}
	enqueue(t, a, id, "")
	results := concurrent(a, b, 2, func(h *Server, i int) response {
		if i == 0 {
			return request(h, "ADMIN", commands, ID(), clearQueue(id, 1))
		}
		return request(h, "MEMBER", commands, ID(), object{"type": "turn.send", "id": id, "text": "After review"})
	})
	later := results[1].expect(t, 200)["id"]
	want := 1
	if results[0].status != 200 {
		results[0].expect(t, 409)
		want = 2
	}
	view := call(t, b, "VIEWER", base+"sessions/"+id, nil, 200)
	second := view["turns"].([]any)[1].(object)
	if second["id"] != later || second["status"] != "queued" || view["session"].(object)["queued"] != float64(want) {
		t.Fatal("clear cancelled a turn admitted after review")
	}
}
