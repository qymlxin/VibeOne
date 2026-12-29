package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

const excerpt = `{"specversion":"1.0","type":"io.vibeone.chat.excerpt.v1","id":"31caedaa-a299-4f8e-adf0-ec131975293a","source":"urn:vibeone:chat:Studio","datacontenttype":"application/json","data":{"text":"Private excerpt"}}`

func file(t *testing.T, raw string) string {
	t.Helper()
	f := filepath.Join(t.TempDir(), "excerpt.json")
	if err := os.WriteFile(f, []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	return f
}
func invoke(t *testing.T, origin, key, source, target, confirm, f string, wantSuccess bool) string {
	t.Helper()
	args := []string{"-source", source, "-target", target}
	if confirm != "" {
		args = append(args, "-confirm", confirm)
	}
	args = append(args, f)
	var output bytes.Buffer
	err := run(t.Context(), args, func(k string) string {
		switch k {
		case "CHAT_INTAKE_ORIGIN":
			return origin
		case "CHAT_INTAKE_KEY":
			if confirm == "" {
				t.Fatal("dry run accessed key")
			}
			return key
		}
		t.Fatal("unexpected environment access")
		return ""
	}, &output)
	if (err == nil) != wantSuccess {
		t.Fatalf("unexpected command result success=%v (%T)", err == nil, err)
	}
	visible := output.String() + fmt.Sprint(err)
	if strings.Contains(visible, "Private excerpt") || strings.Contains(visible, "RESPONSE_BODY") || key != "" && strings.Contains(visible, key) {
		t.Fatal("sensitive data visible")
	}
	return output.String()
}
func previewDigest(t *testing.T, origin, source, target, path string) string {
	t.Helper()
	raw := invoke(t, origin, "", source, target, "", path, true)
	var p preview
	if json.Unmarshal([]byte(raw), &p) != nil || !p.DryRun || p.Target != target || p.Source != source || len(p.Confirmation) != 64 || p.Origin != origin || p.ID == "" {
		t.Fatal("bad preview")
	}
	return p.Confirmation
}
func TestExcerptShapeAndLimits(t *testing.T) {
	for _, invalid := range []string{
		strings.Replace(excerpt, "Private excerpt", " ", 1),
		strings.Replace(excerpt, "Private excerpt", strings.Repeat("👍", 12001), 1),
		strings.Replace(excerpt, "Studio", "studio", 1),
		strings.Replace(excerpt, "excerpt.v1", "excerpt.v2", 1),
		strings.Replace(excerpt, `"data":`, `"endpoint":"http://example.test","data":`, 1),
		strings.Replace(excerpt, `"data":`, `"dAta":`, 1),
		strings.Replace(excerpt, `"text":`, `"author":"user","text":`, 1),
		strings.Replace(excerpt, `"text":`, `"text":"old","te\u0078t":`, 1),
		strings.Replace(excerpt, "31caedaa", "invalid", 1),
		strings.Replace(excerpt, "Private excerpt", `\u0000`, 1),
	} {
		if _, _, err := convert([]byte(invalid), "Studio"); err == nil {
			t.Fatal("accepted malformed event")
		}
	}
	good := strings.Replace(excerpt, "Private excerpt", strings.Repeat("👍", 12000), 1)
	if e, n, err := convert([]byte(good), "Studio"); err != nil || n != 24000 || e.Data["author"] != "VibeOne Chat" || e.Type != "io.vibeone.intake.requested" {
		t.Fatal("invalid conversion")
	}
}
func TestConfirmationAndNoRedirects(t *testing.T) {
	var network atomic.Int32
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		network.Add(1)
		switch {
		case r.URL.Path != "/api/hooks/VO/intake":
			t.Error("unexpected request")
		case network.Load() == 1:
			http.Redirect(w, r, "/never", http.StatusTemporaryRedirect)
		default:
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"id":"RESPONSE_BODY","duplicate":false}`)
		}
	}))
	defer receiver.Close()
	key := rand.Text() + rand.Text()
	f := file(t, excerpt)
	confirmation := previewDigest(t, receiver.URL, "Studio", "VO", f)
	for _, bad := range []string{"", "https://user@example.test", "http://example.test", "https://example.test/api", "https://example.test?key=", "https://other.example.test", "https://example.test:99999"} {
		invoke(t, bad, key, "Studio", "VO", confirmation, f, false)
	}
	invoke(t, receiver.URL, key, "Studio", "VO2", confirmation, f, false)
	invoke(t, receiver.URL, key, "Other", "VO", confirmation, f, false)
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, file(t, excerpt+"\n"), false)
	invoke(t, receiver.URL, "", "Studio", "VO", confirmation, f, false)
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, file(t, strings.Repeat(" ", maxFile+1)), false)
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(f, link); err != nil {
		t.Fatal(err)
	}
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, link, false)
	if network.Load() != 0 {
		t.Fatal("network request before valid confirmation")
	}
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, f, false)
	invoke(t, receiver.URL, key, "Studio", "VO", confirmation, f, false)
	if network.Load() != 2 {
		t.Fatal("redirect or retry")
	}
}

func TestExplicitHandoffAndReplay(t *testing.T) {
	// Stable acknowledgement of the v1 receiver for this synthetic event.
	const want = "e7c0664a8a63c2bc22edebd45243d5d1589372162299b2b4c61be3d30cbaf985"
	key := rand.Text() + rand.Text()
	var accepted atomic.Int32
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/api/hooks/VO/intake" || r.Header.Get("Content-Type") != "application/cloudevents+json" {
			t.Error("wrong request")
		}
		if r.Header.Get("Authorization") != "Bearer "+key {
			http.Error(w, "RESPONSE_BODY", http.StatusUnauthorized)
			return
		}
		var event payload
		if json.NewDecoder(r.Body).Decode(&event) != nil || event.Source != "urn:vibeone:chat:Studio" || event.ID != "31caedaa-a299-4f8e-adf0-ec131975293a" || event.Type != "io.vibeone.intake.requested" || len(event.Data) != 2 || event.Data["text"] != "Private excerpt" || event.Data["author"] != "VibeOne Chat" {
			t.Error("unexpected event")
		}
		w.Header().Set("Content-Type", "application/json")
		duplicate := accepted.Add(1) > 1
		_ = json.NewEncoder(w).Encode(receipt{ID: want, Duplicate: duplicate})
	}))
	defer receiver.Close()
	f := file(t, excerpt)
	confirm := previewDigest(t, receiver.URL, "Studio", "VO", f)
	invoke(t, receiver.URL, rand.Text()+rand.Text(), "Studio", "VO", confirm, f, false)
	for _, duplicate := range []bool{false, true} {
		raw := invoke(t, receiver.URL, key, "Studio", "VO", confirm, f, true)
		var ack receipt
		if json.Unmarshal([]byte(raw), &ack) != nil || ack.ID != want || ack.Duplicate != duplicate {
			t.Fatal("unexpected acknowledgement")
		}
	}
	if accepted.Load() != 2 {
		t.Fatal("unexpected retries")
	}
}

func TestStrictExternalJSON(t *testing.T) {
	for _, body := range []string{"", "{", "{}[]", string([]byte{0xff}), strings.Repeat("[", 65) + strings.Repeat("]", 65), "{\"id\":1,\"id\":2}", "{\"data\":[{\"a\":1,\"a\":2}]}"} {
		if validJSON([]byte(body)) {
			t.Fatal("invalid JSON was accepted")
		}
	}
}
