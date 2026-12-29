package integration

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

const ticket = `{"specversion":"1.0","id":"id","source":"urn:test","type":"io.vibeone.intake.requested","data":{"author":"  作者 ","text":"  请求  "}}`
const issue = `{"action":"opened","repository":{"full_name":"owner/repo"},"issue":{"number":42,"title":"请求","body":"说明","user":{"login":"alice"},"html_url":"https://ignored.invalid"}}`

func sign(raw []byte, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(raw)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func TestIntakeCompatibility(t *testing.T) {
	good, err := cloudEvent([]byte(ticket))
	if err != nil || good.Text != "请求" || good.Author != "作者" || good.Origin != "urn:test" || good.ExternalID != `["urn:test","id"]` {
		t.Fatalf("invalid normalization: %+v %v", good, err)
	}
	extra := strings.Replace(ticket, `"author"`, `"origin":" Helpdesk ","url":"https://example.org/工单","author"`, 1)
	withURL, err := cloudEvent([]byte(extra))
	if err != nil || withURL.Origin != "Helpdesk" || withURL.URL != "https://example.org/工单" {
		t.Fatal("missing metadata")
	}
	// This fixture was generated with the original JSON.stringify and SHA-256.
	external := identity("urn:example:<中文>&", "a\\u2028\u2028\u2029😀")
	key := sha256.Sum256([]byte(identity("VO", "cloudevents", external)))
	if hex.EncodeToString(key[:]) != "6d2c36ef31a19ae9f72f0f060c4ddc8e9dd72ac6108353e3470fab5a91f889c4" {
		t.Fatal("original ID changed")
	}
}

func TestInvalidIntake(t *testing.T) {
	for _, edit := range [][2]string{
		{`"1.0"`, `"0.3"`}, {`"id":"id"`, `"ID":"id"`}, {`"id":"id"`, `"id":"first","id":"id"`},
		{`"urn:test"`, `""`}, {`"io.vibeone.intake.requested"`, `"io.vibeone.release"`},
		{"作者", strings.Repeat("😀", 91)}, {"请求", strings.Repeat("中", 24001)}, {"请求", `\u0000`}, {"请求", " "},
		{"请求", "\xff"}, {`"text"`, `"role":"admin","text"`}, {`"text"`, `"origin":null,"text"`},
		{`"text"`, `"url":"http://example.org","text"`}, {`"text"`, `"url":"https://secret@example.org","text"`},
		{`"text"`, `"url":"javascript:alert()","text"`}, {`"text"`, `"author":"two","text"`},
	} {
		input := strings.Replace(ticket, edit[0], edit[1], 1)
		if _, err := cloudEvent([]byte(input)); err == nil {
			t.Fatalf("accepted invalid %q", edit[0])
		}
	}
}

func TestGitHubBoundary(t *testing.T) {
	secret := strings.Repeat("s", 32)
	raw := []byte(issue)
	sig := sign(raw, secret)
	for _, tc := range []struct{ body, signature, event, repo string }{
		{issue + " ", sig, "issues", "Owner/Repo"},
		{issue, sig, "issues", "other/repo"},
		{issue, sig, "push", "Owner/Repo"},
		{issue, "", "ping", "Owner/Repo"},
		{`{"a":1,"a":2}`, sign([]byte(`{"a":1,"a":2}`), secret), "issues", "Owner/Repo"},
	} {
		if _, _, err := GitHub(t.Context(), nil, "VO", []byte(tc.body), tc.signature, tc.event, secret, tc.repo); err == nil {
			t.Errorf("accepted %q", tc.event)
		}
	}
	for _, tc := range [][2]string{
		{"ping", issue},
		{"issues", strings.Replace(issue, "opened", "closed", 1)},
		{"issues", strings.Replace(issue, `"number"`, `"pull_request":{},"number"`, 1)},
	} {
		data := []byte(tc[1])
		got, duplicate, err := GitHub(t.Context(), nil, "VO", data, sign(data, secret), tc[0], secret, "Owner/Repo")
		if err != nil || duplicate || got.ID != "" {
			t.Errorf("expected ignored %q: %v", tc[0], err)
		}
	}
	item, err := githubIssue(raw, "Owner/Repo")
	if err != nil || item.Text != "请求\n\n说明" || item.URL != "https://github.com/Owner/Repo/issues/42" || item.ExternalID != "owner/repo#42" {
		t.Fatalf("wrong issue: %+v %v", item, err)
	}
	large := []byte(strings.Replace(issue, "说明", strings.Repeat("😀", 14000), 1))
	item, err = githubIssue(large, "Owner/Repo")
	if err != nil || !valid(item.Text, 24000) || !strings.HasSuffix(item.Text, "完整内容见原工单") {
		t.Fatal("issue length bound")
	}
}

func TestIntakeConcurrency(t *testing.T) {
	db := isolated(t)
	ctx := t.Context()
	type outcome struct {
		id        string
		duplicate bool
		err       error
	}
	do := func(project string) outcome {
		var got outcome
		got.err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
			value, dup, err := Intake(ctx, tx, project, []byte(ticket))
			got.id, got.duplicate = value.ID, dup
			return err
		})
		return got
	}
	const count = 24
	done := make(chan outcome, count)
	for range count {
		go func() { done <- do("VO") }()
	}
	inserts := 0
	for range count {
		got := <-done
		if got.err != nil || got.id != "b3b069f5ddfe30d3120cb19e07ea2c58bd01e0fff06dbd47c5847057dbc124d3" {
			t.Errorf("receipt: %+v", got)
		}
		if !got.duplicate {
			inserts++
		}
	}
	if inserts != 1 {
		t.Fatalf("expected 1 insert, got %d", inserts)
	}
	if _, err := db.Exec(ctx, `UPDATE vo_intake SET body=body||'{"version":2,"state":"linked"}'::jsonb WHERE project='VO'`); err != nil {
		t.Fatal(err)
	}
	if r := do("VO"); r.err != nil || !r.duplicate {
		t.Fatal(r)
	}
	if r := do("OTHER"); r.err != nil || r.duplicate {
		t.Fatal(r)
	}
	var linked int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM vo_intake WHERE project='VO' AND body->>'state'='linked'`).Scan(&linked); err != nil || linked != 1 {
		t.Fatal("linked item changed")
	}
}

func TestGitHubReplay(t *testing.T) {
	db := isolated(t)
	ctx := t.Context()
	secret := strings.Repeat("s", 32)
	send := func(ctx context.Context, raw []byte, dup bool) error {
		return pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
			got, duplicate, err := GitHub(ctx, tx, "VO", raw, sign(raw, secret), "issues", secret, "Owner/Repo")
			if err != nil {
				return err
			}
			if got.ID != "0af547d8be50b61227c96ee51d25d75c5ed2291b33f65adce9fcc2e61e7ebf1c" || duplicate != dup {
				return fmt.Errorf("wrong issue identity or duplicate flag")
			}
			return nil
		})
	}
	if err := send(ctx, []byte(issue), false); err != nil {
		t.Fatal(err)
	}
	if err := send(ctx, []byte(strings.NewReplacer("opened", "reopened", "说明", "新内容").Replace(issue)), true); err != nil {
		t.Fatal(err)
	}
	var body []byte
	if err := db.QueryRow(ctx, `SELECT body FROM vo_intake WHERE project='VO'`).Scan(&body); err != nil {
		t.Fatal(err)
	}
	var got intakeItem
	if err := json.Unmarshal(body, &got); err != nil || got.State != "pending" || got.Version != 1 || got.Text != "请求\n\n说明" || got.CreatedAt == "" || got.UpdatedAt != got.CreatedAt {
		t.Fatalf("issue replay changed item: %+v %v", got, err)
	}
}
