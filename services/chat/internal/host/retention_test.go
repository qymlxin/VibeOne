package host

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
)

func reviewDelete(t *testing.T, h *Server, id string) object {
	t.Helper()
	item := call(t, h, "ADMIN", base+"sessions/"+id, nil, 200)["session"].(map[string]any)
	return object{"type": "session.delete", "id": id, "title": item["title"], "updatedAt": item["updatedAt"], "turnCount": item["turnCount"]}
}

func TestDeleteRequiresAdministratorAndReviewedArchive(t *testing.T) {
	a, b, _ := servers(t)
	id := command(t, a, object{"type": "session.create", "title": "A  复核 / v1", "agentIds": []string{"steward"}})
	call(t, b, "ADMIN", commands, reviewDelete(t, a, id), 409)
	archive := func(value bool) { command(t, a, object{"type": "session.archive", "id": id, "value": value}) }
	archive(true)
	before := reviewDelete(t, b, id)
	for _, who := range []string{"MEMBER", "VIEWER", "OTHER"} {
		call(t, a, who, commands, before, 403)
	}
	call(t, a, "NODE", commands, before, 401)
	for _, device := range []bool{false, true} {
		req := httptest.NewRequest(http.MethodPost, origin+commands, strings.NewReader(jsonText(before)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", ID())
		status := 403
		if device {
			status = 401
			req.Header.Set("Authorization", "Device test")
			req.Header.Set("Origin", origin)
		} else {
			req.Header.Set("Authorization", "Bearer "+os.Getenv("CHAT_TEST_ADMIN"))
		}
		w := httptest.NewRecorder()
		a.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatal("invalid archive credentials accepted")
		}
	}
	for _, k := range []string{"title", "id", "updatedAt", "turnCount"} {
		partial := reviewDelete(t, a, id)
		delete(partial, k)
		call(t, b, "ADMIN", commands, partial, 400)
	}
	for _, bad := range []struct {
		k      string
		v      any
		status int
	}{
		{"title", "A 复核 / v1", 409}, {"title", "A  复核 / v1 ", 409},
		{"turnCount", 1, 409}, {"turnCount", -1, 400}, {"updatedAt", 1, 409},
		{"updatedAt", 0, 400}, {"force", true, 400},
	} {
		stale := reviewDelete(t, a, id)
		stale[bad.k] = bad.v
		call(t, b, "ADMIN", commands, stale, bad.status)
	}
	archive(false)
	archive(true)
	next := reviewDelete(t, b, id)
	if next["updatedAt"].(float64) <= before["updatedAt"].(float64) {
		t.Fatal("did not invalidate stale review")
	}
	call(t, a, "ADMIN", commands, before, 409)
	command(t, b, next)
}

func TestDeleteRetainsReceiptsAcrossReplicas(t *testing.T) {
	a, b, _ := servers(t)
	keep := create(t, b)
	createKey, sendKey, deleteKey := ID(), ID(), ID()
	createBody := object{"type": "session.create", "title": "Remove me", "agentIds": []string{"steward"}}
	created := request(a, "ADMIN", commands, createKey, createBody).expect(t, 200)
	id := created["id"].(string)
	sendBody := object{"type": "turn.send", "id": id, "text": "temporary content", "agentId": "steward"}
	sent := request(b, "ADMIN", commands, sendKey, sendBody).expect(t, 200)
	turn := sent["id"].(string)
	job := poll(t, a, "private-node", "codex")
	call(t, b, "NODE", nodePath+"finish", object{"id": turn, "lease": job["lease"], "status": "succeeded", "answer": "done",
		"steps": []object{}, "context": "private-context"}, 200)
	command(t, a, object{"type": "session.archive", "id": id, "value": true})
	insert := func(q string, args ...any) {
		t.Helper()
		if _, err := a.db.Exec(t.Context(), q, args...); err != nil {
			t.Fatal(err)
		}
	}
	insert("INSERT INTO chat_turn_images VALUES ('VO',$1,'[]')", turn)
	insert("INSERT INTO chat_turn_order VALUES ('VO',$1,1)", turn)
	insert(`INSERT INTO chat_tool_requests(project,id,turn,session,actor,tool,expires,updated,state)
   VALUES('VO',$1,$2,$3,'alice','Write',1,1,'cancelled')`, ID(), turn, id)
	remove := reviewDelete(t, b, id)

	// An operator-owned external foreign key must protect the session. A
	// rejected attempt leaves both the children and the receipt key intact.
	insert("CREATE TABLE retention_keep(project text,session text,FOREIGN KEY(project,session) REFERENCES chat_sessions(project,id))")
	insert("INSERT INTO retention_keep VALUES('VO',$1)", id)
	request(b, "ADMIN", commands, deleteKey, remove).expect(t, 409)
	check := func(want int) {
		t.Helper()
		var count int
		err := b.db.QueryRow(t.Context(), `SELECT
    (SELECT count(*) FROM chat_sessions WHERE project='VO' AND id=$1)
   +(SELECT count(*) FROM chat_contexts WHERE project='VO' AND session=$1)
   +(SELECT count(*) FROM chat_turns WHERE project='VO' AND session=$1)
   +(SELECT count(*) FROM chat_turn_images WHERE project='VO' AND batch=$2)
   +(SELECT count(*) FROM chat_turn_meta WHERE project='VO' AND turn=$2)
   +(SELECT count(*) FROM chat_turn_order WHERE project='VO' AND turn=$2)
   +(SELECT count(*) FROM chat_tool_requests WHERE project='VO' AND turn=$2)`, id, turn).Scan(&count)
		if err != nil || count != want {
			t.Fatalf("wrong child count %d expected %d (%v)", count, want, err)
		}
	}
	check(7)
	insert("DELETE FROM retention_keep WHERE project='VO' AND session=$1", id)
	insert("CREATE TABLE retention_later(project text,session text,FOREIGN KEY(project,session) REFERENCES chat_sessions(project,id) DEFERRABLE INITIALLY DEFERRED)")
	insert("INSERT INTO retention_later VALUES('VO',$1)", id)
	request(a, "ADMIN", commands, deleteKey, remove).expect(t, 409)
	check(7)
	insert("DELETE FROM retention_later WHERE project='VO' AND session=$1", id)
	var group sync.WaitGroup
	var responses [2]response
	for i, h := range []*Server{a, b} {
		group.Go(func() { responses[i] = request(h, "ADMIN", commands, deleteKey, remove) })
	}
	group.Wait()
	for _, response := range responses {
		if response.expect(t, 200)["id"] != id {
			t.Fatal("receipt mismatch")
		}
	}
	if request(a, "ADMIN", commands, createKey, createBody).expect(t, 200)["id"] != id ||
		request(b, "ADMIN", commands, sendKey, sendBody).expect(t, 200)["id"] != turn {
		t.Fatal("command replay created a replacement")
	}
	request(a, "ADMIN", commands, deleteKey, jsonText(remove)+" ").expect(t, 409)
	request(a, "ADMIN", commands, ID(), remove).expect(t, 404)
	check(0)
	call(t, b, "ADMIN", base+"sessions/"+keep, nil, 200)
	call(t, b, "ADMIN", base+"sessions/"+id, nil, 404)
}

func TestDeleteChecksActualWorkAndPendingApprovals(t *testing.T) {
	a, b, _ := servers(t)
	id := create(t, a)
	turn := enqueue(t, b, id, "steward")
	write := func(q string, args ...any) {
		t.Helper()
		if _, err := a.db.Exec(t.Context(), q, args...); err != nil {
			t.Fatal(err)
		}
	}
	// Simulate an external writer with inconsistent counters.
	write("UPDATE chat_sessions SET queued=0,archived=true WHERE project='VO' AND id=$1", id)
	remove := reviewDelete(t, b, id)
	call(t, b, "ADMIN", commands, remove, 409)
	write(`UPDATE chat_turns SET status='running',instance='test',lease='test',expires=statement_timestamp()+interval '1 minute'
 WHERE project='VO' AND id=$1`, turn)
	call(t, b, "ADMIN", commands, remove, 409)
	write("UPDATE chat_turns SET status='failed',instance=NULL,lease=NULL,expires=NULL WHERE project='VO' AND id=$1", turn)
	write(`INSERT INTO chat_tool_requests(project,id,turn,session,actor,tool,expires,updated,state,prompt)
   VALUES('VO',$1,$2,$3,'alice','Write',9999999999999,1,'pending','{}')`, ID(), turn, id)
	call(t, b, "ADMIN", commands, remove, 409)
	call(t, a, "ADMIN", base+"sessions/"+id, nil, 200)
}

func TestDeleteAndRestoreSerializeAcrossHosts(t *testing.T) {
	a, b, _ := servers(t)
	id := create(t, a)
	command(t, b, object{"type": "session.archive", "id": id, "value": true})
	remove := reviewDelete(t, b, id)
	restore := object{"type": "session.archive", "id": id, "value": false}
	var group sync.WaitGroup
	var deletion, recovery response
	group.Go(func() { deletion = request(a, "ADMIN", commands, ID(), remove) })
	group.Go(func() { recovery = request(b, "ADMIN", commands, ID(), restore) })
	group.Wait()
	if deletion.status == 200 {
		recovery.expect(t, 404)
		call(t, b, "ADMIN", base+"sessions/"+id, nil, 404)
	} else {
		deletion.expect(t, 409)
		recovery.expect(t, 200)
		if reviewDelete(t, b, id)["updatedAt"] == remove["updatedAt"] {
			t.Fatal("old review still valid")
		}
	}
}

func TestDeleteRejectsInconsistentBatchOwnership(t *testing.T) {
	a, b, _ := servers(t)
	first, second := create(t, a), create(t, b)
	var root string
	for _, id := range []string{first, second} {
		turn := enqueue(t, a, id, "steward")
		command(t, a, object{"type": "turn.cancel", "id": turn})
		command(t, a, object{"type": "session.archive", "id": id, "value": true})
		if root == "" {
			root = turn
			continue
		}
		if _, err := b.db.Exec(t.Context(), "UPDATE chat_turn_meta SET batch=$1 WHERE project='VO' AND turn=$2", root, turn); err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{first, second} {
		call(t, b, "ADMIN", commands, reviewDelete(t, a, id), 409)
		call(t, b, "ADMIN", base+"sessions/"+id, nil, 200)
	}
}
