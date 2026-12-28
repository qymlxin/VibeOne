package host

import (
	"strings"
	"testing"
)

const inboxPath = base + "resources/inbox/current"

func pendingFile(t *testing.T, a *Server) (object, object) {
	t.Helper()
	agent := command(t, a, object{"type": "agent.create", "engine": "claude", "name": "Review", "role": "QA"})
	id := create(t, a, agent)
	turn := call(t, a, "MEMBER", commands, object{"type": "turn.send", "id": id, "text": "review"}, 200)["id"]
	job := poll(t, a, "test", "claude")
	requestID := ID()
	beat := object{"id": turn, "lease": job["lease"], "request": object{"id": requestID, "tool": "Edit", "path": "src/test.go", "bytes": 32, "removed": 18, "all": false}}
	call(t, a, "NODE", nodePath+"heartbeat", beat, 200)
	return beat, object{"type": "turn.respond", "id": turn, "requestId": requestID, "allow": true}
}

func TestOnlySenderCanDecideOnceAcrossReplicas(t *testing.T) {
	a, b, restart := servers(t)
	beat, reply := pendingFile(t, a)
	call(t, b, "VIEWER", inboxPath, nil, 403)
	for _, user := range []string{"ADMIN", "MEMBER"} {
		raw := request(b, user, inboxPath, "", nil).expect(t, 200)
		if strings.Contains(jsonText(raw), "src/test.go") != (user == "MEMBER") {
			t.Fatal("wrong prompt recipient")
		}
	}
	call(t, b, "ADMIN", commands, reply, 403)
	deny := object{"type": "turn.respond", "id": reply["id"], "requestId": reply["requestId"], "allow": false}
	done := make(chan response, 2)
	go func() { done <- request(a, "MEMBER", commands, ID(), reply) }()
	go func() { done <- request(b, "MEMBER", commands, ID(), deny) }()
	left, right := <-done, <-done
	if left.status > right.status {
		left, right = right, left
	}
	left.expect(t, 200)
	right.expect(t, 409)
	closed := restart()
	grant := call(t, closed, "NODE", nodePath+"heartbeat", beat, 200)
	if !strings.Contains(jsonText(grant), reply["requestId"].(string)) {
		t.Fatal("lost the matching reply")
	}
	stale := call(t, b, "NODE", nodePath+"heartbeat", beat, 200)
	if stale["decision"].(map[string]any)["allow"] != false {
		t.Fatal("replayed a decision")
	}
	if strings.Contains(jsonText(call(t, b, "MEMBER", inboxPath, nil, 200)), "src/test.go") {
		t.Fatal("retained private detail")
	}
}

func TestPendingDecisionStopsAtEitherDeadline(t *testing.T) {
	for _, expired := range []string{"request", "lease"} {
		t.Run(expired, func(t *testing.T) {
			a, b, _ := servers(t)
			beat, reply := pendingFile(t, a)
			query := "UPDATE chat_tool_requests SET expires=0"
			if expired == "lease" {
				query = "UPDATE chat_turns SET expires=clock_timestamp()-interval '1 second' WHERE lease IS NOT NULL"
			}
			if _, err := b.db.Exec(t.Context(), query); err != nil {
				t.Fatal(err)
			}
			inbox := call(t, a, "MEMBER", inboxPath, nil, 200)
			if len(inbox["items"].([]any)) != 0 {
				t.Fatal("inactive request is still visible")
			}
			call(t, b, "MEMBER", commands, reply, 409)
			if expired == "request" {
				denied := call(t, b, "NODE", nodePath+"heartbeat", beat, 200)
				if denied["decision"].(map[string]any)["allow"] != false {
					t.Fatal("approved late")
				}
			} else {
				call(t, b, "NODE", nodePath+"heartbeat", beat, 409)
			}
			var remaining int
			if err := a.db.QueryRow(t.Context(), "SELECT count(*) FROM chat_tool_requests WHERE prompt IS NOT NULL OR response IS NOT NULL").Scan(&remaining); err != nil || remaining != 0 {
				t.Fatal("sensitive payload retained")
			}
		})
	}
}
