package host

import (
	"crypto/rand"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const deviceList = base + "devices"
const claimPath = "/v1/devices/claim"
const statePath = "/v1/devices/state"
const progressPath = "/v1/devices/space"

func deviceRequest(h http.Handler, token, path string, body any) response {
	method := http.MethodGet
	if body != nil {
		method = http.MethodPost
	}
	r := httptest.NewRequest(method, origin+path, strings.NewReader(jsonText(body)))
	r.Header.Set("Origin", origin)
	r.Header.Set("Content-Type", "application/json")
	if token != "" {
		r.Header.Set("Authorization", "Device "+token)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return response{w.Code, w.Body.String()}
}
func issue(t *testing.T, s *Server) object {
	t.Helper()
	return request(s, "ADMIN", deviceList, ID(), object{"action": "start"}).expect(t, 200)
}
func claim(t *testing.T, s *Server, invitation object) object {
	t.Helper()
	return deviceRequest(s, "", claimPath, object{"name": "Phone", "code": invitation["code"]}).expect(t, 200)
}
func TestDeviceRequiresItsOwnPrimaryAndReadsOnlyCurrentProject(t *testing.T) {
	a, b, reboot := servers(t)
	invitation := issue(t, a)
	pending := claim(t, b, invitation)
	token := pending["token"].(string)
	if !deviceHex(token, 64) || pending["expiresAt"] != invitation["expiresAt"] {
		t.Fatal("wrong pairing grant")
	}
	before := deviceRequest(a, token, statePath, nil).expect(t, 200)
	if before["project"] != nil || before["state"] != "pending" {
		t.Fatal("unconfirmed device has project access")
	}
	deviceRequest(b, token, progressPath, nil).expect(t, 403)
	list := call(t, a, "ADMIN", deviceList, nil, 200)["devices"].([]any)
	if len(list) != 1 || len(list[0].(object)) != 4 || list[0].(object)["state"] != "pending" {
		t.Fatal("unexpected device disclosure")
	}
	if len(call(t, b, "MEMBER", deviceList, nil, 200)["devices"].([]any)) != 0 {
		t.Fatal("another person's device listed")
	}
	approve := object{"action": "approve", "id": invitation["id"], "verification": pending["verification"]}
	request(a, "MEMBER", deviceList, ID(), approve).expect(t, 404)
	request(a, "ADMIN", "/v1/projects/XX/devices", ID(), approve).expect(t, 403)
	if request(a, "ADMIN", deviceList, ID(), approve).expect(t, 200)["confirmed"] != true {
		t.Fatal("confirmation failed")
	}
	request(b, "ADMIN", deviceList, ID(), approve).expect(t, 409)
	active := deviceRequest(b, token, statePath, nil).expect(t, 200)
	if active["project"].(object)["id"] != "VO" || active["state"] != "active" {
		t.Fatal("invalid bound project")
	}
	for _, p := range []string{"/v1/me", deviceList, commands, nodePath + "poll", base + "resources/library/0"} {
		deviceRequest(b, token, p, nil).expect(t, 401)
	}
	deviceRequest(b, token, commands, object{"type": "session.create"}).expect(t, 401)
	deviceRequest(b, token, recordList, nil).expect(t, 401)
	deviceRequest(b, token, commands, recordBody(ID(), "", "private")).expect(t, 401)
	t.Setenv("CHAT_TEST_DEVICE_BEARER", token)
	call(t, b, "DEVICE_BEARER", "/v1/me", nil, 401)
	call(t, b, "ADMIN", statePath, nil, 401)
	id := create(t, a)
	path := "/v1/devices/sessions/" + id
	command(t, a, object{"type": "session.archive", "id": id, "value": true})
	deviceRequest(b, token, path, nil).expect(t, 404)
	command(t, a, object{"type": "session.archive", "id": id, "value": false})
	foreign := call(t, b, "OTHER", "/v1/projects/XX/commands", object{"type": "session.create", "title": "Private", "agentIds": []string{"steward"}}, 200)
	deviceRequest(b, token, "/v1/devices/sessions/"+foreign["id"].(string), nil).expect(t, 404)
	enqueue(t, a, id, "steward")
	sessions := deviceRequest(b, token, progressPath, nil).expect(t, 200)["sessions"].([]any)
	if len(sessions) != 1 || len(sessions[0].(object)) != 7 || sessions[0].(object)["id"] != id {
		t.Fatal("invalid session projection")
	}
	turns := deviceRequest(b, token, path, nil).expect(t, 200)["turns"].([]any)
	if len(turns) != 1 || len(turns[0].(object)) != 5 || turns[0].(object)["text"] != "Hello" {
		t.Fatal("invalid turn projection")
	}
	c := reboot()
	if deviceRequest(c, token, statePath, nil).expect(t, 200)["expiresAt"] != active["expiresAt"] {
		t.Fatal("restart changed deadline")
	}
	t.Setenv("CHAT_TEST_ADMIN", rand.Text()+rand.Text())
	deviceRequest(reboot(), token, statePath, nil).expect(t, 401)
	// The original two replicas still have the old immutable policy.
	c.devicesByProject = newDeviceScopes(c.policy, "https://another.example")
	deviceRequest(c, token, statePath, nil).expect(t, 401)
	c.devicesByProject = newDeviceScopes(c.policy, origin)
	delete(c.devicesByProject["VO"], "alice")
	deviceRequest(c, token, statePath, nil).expect(t, 401)
}

func TestConcurrentDeviceClaimsAndReplicaRevocation(t *testing.T) {
	a, b, _ := servers(t)
	invitation := issue(t, a)
	done := make(chan response, 2)
	for _, s := range []*Server{a, b} {
		go func() { done <- deviceRequest(s, "", claimPath, object{"code": invitation["code"], "name": "Tablet"}) }()
	}
	x, y := <-done, <-done
	if x.status != 200 {
		x, y = y, x
	}
	pending := x.expect(t, 200)
	y.expect(t, 401)
	token := pending["token"].(string)
	approve := object{"action": "approve", "id": invitation["id"], "verification": pending["verification"]}
	request(a, "ADMIN", deviceList, ID(), approve).expect(t, 200)
	deviceRequest(b, token, progressPath, nil).expect(t, 200)
	revoke := object{"action": "revoke", "id": invitation["id"]}
	request(a, "VIEWER", deviceList, ID(), revoke).expect(t, 404)
	request(b, "ADMIN", deviceList, ID(), revoke).expect(t, 200)
	deviceRequest(a, token, progressPath, nil).expect(t, 401)
	deviceRequest(b, token, statePath, nil).expect(t, 401)
}

func TestDeviceWrongCodeLeaveAndExpiry(t *testing.T) {
	a, b, _ := servers(t)
	invitation := issue(t, a)
	pending := claim(t, b, invitation)
	wrong := "00000000"
	if pending["verification"] == wrong {
		wrong = "00000001"
	}
	approve := object{"action": "approve", "id": invitation["id"], "verification": wrong}
	if request(a, "ADMIN", deviceList, ID(), approve).expect(t, 200)["confirmed"] != false {
		t.Fatal("bad verification accepted")
	}
	deviceRequest(b, pending["token"].(string), statePath, nil).expect(t, 401)
	token := claim(t, a, issue(t, b))["token"].(string)
	deviceRequest(a, token, "/v1/devices/leave", object{"extra": 1}).expect(t, 400)
	deviceRequest(b, token, "/v1/devices/leave", object{}).expect(t, 200)
	deviceRequest(a, token, statePath, nil).expect(t, 401)
	invitation = issue(t, a)
	pending = claim(t, b, invitation)
	if _, err := a.db.Exec(t.Context(), "UPDATE chat_devices SET expires=0"); err != nil {
		t.Fatal(err)
	}
	deviceRequest(b, pending["token"].(string), statePath, nil).expect(t, 401)
	request(a, "ADMIN", deviceList, ID(), object{"action": "approve", "id": invitation["id"], "verification": pending["verification"]}).expect(t, 404)
	if len(call(t, b, "ADMIN", deviceList, nil, 200)["devices"].([]any)) != 0 {
		t.Fatal("expired device listed")
	}
}

func TestDeviceEnrollmentIsStrictAndLimitedAcrossReplicas(t *testing.T) {
	a, b, _ := servers(t)
	start := object{"action": "start"}
	r := httptest.NewRequest("POST", origin+claimPath, strings.NewReader("{}"))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	a.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal("missing origin accepted")
	}
	request(a, "ADMIN", deviceList, "", start).expect(t, 400)
	request(a, "ADMIN", deviceList, ID(), object{"action": "start", "owner": "bob"}).expect(t, 400)
	request(a, "ADMIN", deviceList, ID(), `{"action":"start","action":"start"}`).expect(t, 400)
	request(a, "ADMIN", deviceList, ID(), strings.Repeat("x", 1025)).expect(t, 413)
	call(t, a, "ADMIN", deviceList+"?", nil, 400)
	key := ID()
	invitation := request(a, "ADMIN", deviceList, key, start).expect(t, 200)
	request(b, "ADMIN", deviceList, key, start).expect(t, 409)
	for _, name := range []string{"", " ", "hidden\u202evalue", strings.Repeat("x", 65)} {
		deviceRequest(a, "", claimPath, object{"code": invitation["code"], "name": name}).expect(t, 400)
	}
	for range 3 {
		issue(t, a)
	}
	done := make(chan response, 2)
	for _, s := range []*Server{a, b} {
		go func() { done <- request(s, "ADMIN", deviceList, ID(), start) }()
	}
	x, y := <-done, <-done
	if x.status != 200 {
		x, y = y, x
	}
	x.expect(t, 200)
	y.expect(t, 409)
	request(b, "VIEWER", deviceList, ID(), start).expect(t, 200)
}
