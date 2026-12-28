package host

import "testing"

func TestReviseRequiresOriginalActor(t *testing.T) {
	a, b, restart := servers(t)
	sid := create(t, a)
	turn := call(t, a, "MEMBER", commands, object{"type": "turn.send", "id": sid, "text": "original"}, 200)["id"]
	revise := object{"type": "turn.revise", "previous": "original", "text": "revised", "id": turn}
	call(t, b, "ADMIN", commands, revise, 403)
	call(t, a, "MEMBER", commands, revise, 200)
	call(t, b, "MEMBER", commands, revise, 409)
	job := poll(t, restart(), "first", "codex")
	if job["text"] != "revised" {
		t.Fatal("revision lost on restart")
	}
}
