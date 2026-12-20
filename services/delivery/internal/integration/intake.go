package integration

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"

	"github.com/jackc/pgx/v5"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

type intakeItem struct {
	ID         string `json:"id"`
	Version    int    `json:"version"`
	CreatedAt  string `json:"createdAt"`
	UpdatedAt  string `json:"updatedAt"`
	Source     string `json:"source"`
	ExternalID string `json:"externalId"`
	Author     string `json:"author"`
	Origin     string `json:"origin"`
	URL        string `json:"url,omitempty"`
	Text       string `json:"text"`
	State      string `json:"state"`
}

func invalidIntake() error {
	return domain.Fail(400, "invalid_input", "请核对工单来源、编号、作者和内容")
}

// Match the JavaScript client's trim and UTF-16 length limits, including astral characters.
func trim(s string) string {
	return strings.TrimFunc(s, func(r rune) bool { return r == '\ufeff' || (r != 0x85 && unicode.IsSpace(r)) })
}

func prefix(s string, limit int) string {
	for i, r := range s {
		limit -= utf16.RuneLen(r)
		if limit < 0 {
			return s[:i]
		}
	}
	return s
}

func valid(s string, limit int) bool {
	return s != "" && !strings.ContainsRune(s, 0) && len(prefix(s, limit)) == len(s)
}

// The original intake key hashes JSON.stringify([project, channel, externalID]).
// JSON.stringify leaves HTML metacharacters and Unicode line separators intact.
func identity(parts ...string) string {
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(parts)
	s := strings.TrimSuffix(out.String(), "\n")
	if !strings.Contains(s, `\u202`) {
		return s
	}
	// Only unescape real line separators, never an escaped literal such as "\\u2028".
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] != '\\' {
			b.WriteByte(s[i])
			continue
		}
		switch {
		case strings.HasPrefix(s[i:], `\u2028`):
			b.WriteRune('\u2028')
			i += 5
		case strings.HasPrefix(s[i:], `\u2029`):
			b.WriteRune('\u2029')
			i += 5
		default:
			b.WriteString(s[i : i+2])
			i++
		}
	}
	return b.String()
}

func store(ctx context.Context, tx pgx.Tx, project string, item intakeItem) (domain.Result, bool, error) {
	key := sha256.Sum256([]byte(identity(project, item.Source, item.ExternalID)))
	item.ID = hex.EncodeToString(key[:])
	item.State = "pending"
	item.Version = 1
	item.CreatedAt = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	item.UpdatedAt = item.CreatedAt
	body, err := json.Marshal(item)
	if err != nil {
		return domain.Result{}, false, err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO vo_intake(project,id,body) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, project, item.ID, body)
	if err != nil {
		return domain.Result{}, false, err
	}
	if tag.RowsAffected() == 0 {
		// A separate statement sees the winning transaction under READ COMMITTED.
		var prior domain.Result
		err = tx.QueryRow(ctx, `SELECT id,(body->>'version')::int FROM vo_intake
			WHERE project=$1 AND body->>'source'=$2 AND body->>'externalId'=$3`, project, item.Source, item.ExternalID).Scan(&prior.ID, &prior.Version)
		return prior, true, err
	}
	return domain.Result{ID: item.ID, Version: 1, Type: "intake.received", Note: item.Source}, false, nil
}

// Intake receives one authenticated CloudEvent. The caller commits the audit and
// outgoing events with the insert only when duplicate is false.
func Intake(ctx context.Context, tx pgx.Tx, project string, raw []byte) (domain.Result, bool, error) {
	item, err := cloudEvent(raw)
	if err != nil {
		return domain.Result{}, false, err
	}
	return store(ctx, tx, project, item)
}

func cloudEvent(raw []byte) (intakeItem, error) {
	var envelope map[string]json.RawMessage
	if domain.ValidateJSON(raw) != nil || json.Unmarshal(raw, &envelope) != nil {
		return intakeItem{}, invalidIntake()
	}
	var spec, typ, id, source string
	var data map[string]json.RawMessage
	if json.Unmarshal(envelope["specversion"], &spec) != nil || spec != "1.0" ||
		json.Unmarshal(envelope["type"], &typ) != nil || typ != "io.vibeone.intake.requested" ||
		json.Unmarshal(envelope["id"], &id) != nil || json.Unmarshal(envelope["source"], &source) != nil ||
		json.Unmarshal(envelope["data"], &data) != nil {
		return intakeItem{}, invalidIntake()
	}
	source, id = trim(source), trim(id)
	if !valid(source, 180) || !valid(id, 180) {
		return intakeItem{}, invalidIntake()
	}
	item := intakeItem{Source: "cloudevents", ExternalID: identity(source, id), Origin: source}
	for name, v := range data {
		var value string
		if json.Unmarshal(v, &value) != nil || value == "" {
			return intakeItem{}, invalidIntake()
		}
		switch name {
		case "author":
			item.Author = trim(value)
		case "text":
			item.Text = trim(value)
		case "origin":
			item.Origin = trim(value)
		case "url":
			u, err := url.Parse(value)
			if !valid(value, 2000) || err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
				return intakeItem{}, invalidIntake()
			}
			item.URL = value
		default:
			return intakeItem{}, invalidIntake()
		}
	}
	if !valid(item.Author, 180) || !valid(item.Origin, 180) || !valid(item.Text, 24000) || !valid(item.ExternalID, 500) {
		return intakeItem{}, invalidIntake()
	}
	return item, nil
}

var repoName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}/[a-zA-Z0-9_.-]{1,100}$`)

// GitHub accepts only issues from the project-configured repository. An empty
// result ID denotes a signed ping or an ignored action, with nothing to audit.
func GitHub(ctx context.Context, tx pgx.Tx, project string, raw []byte, signature, event, secret, repository string) (domain.Result, bool, error) {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(raw)
	expected := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	if len(secret) < 32 || !hmac.Equal([]byte(signature), []byte(expected)) {
		return domain.Result{}, false, domain.Fail(401, "invalid_signature", "GitHub 签名无效")
	}
	if event == "ping" {
		return domain.Result{}, false, nil
	}
	if event != "issues" {
		return domain.Result{}, false, invalidIntake()
	}
	item, err := githubIssue(raw, repository)
	if err != nil || item.Source == "" {
		return domain.Result{}, false, err
	}
	return store(ctx, tx, project, item)
}

func githubIssue(raw []byte, repository string) (intakeItem, error) {
	var delivery struct {
		Action     string `json:"action"`
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
		Issue struct {
			Number      int64           `json:"number"`
			PullRequest json.RawMessage `json:"pull_request"`
			Title       string          `json:"title"`
			Body        *string         `json:"body"`
			User        struct {
				Login string `json:"login"`
			} `json:"user"`
		} `json:"issue"`
	}
	if domain.ValidateJSON(raw) != nil || json.Unmarshal(raw, &delivery) != nil || delivery.Action == "" {
		return intakeItem{}, invalidIntake()
	}
	if !repoName.MatchString(repository) || strings.HasSuffix(repository, "/.") || strings.HasSuffix(repository, "/..") || !strings.EqualFold(repository, delivery.Repository.FullName) {
		return intakeItem{}, domain.Fail(403, "forbidden", "工单仓库未授权")
	}
	i := delivery.Issue
	if i.PullRequest != nil || (delivery.Action != "opened" && delivery.Action != "reopened") {
		return intakeItem{}, nil
	}
	author := trim(i.User.Login)
	if i.Number <= 0 || i.Number > 1<<53-1 || !valid(author, 180) || !valid(i.Title, 500) || trim(i.Title) == "" {
		return intakeItem{}, invalidIntake()
	}
	text := i.Title
	if i.Body != nil && *i.Body != "" {
		if !valid(*i.Body, 65536) {
			return intakeItem{}, invalidIntake()
		}
		text += "\n\n" + *i.Body
	}
	if len(prefix(text, 24000)) != len(text) {
		text = prefix(text, 23950) + "\n… 完整内容见原工单"
	}
	return intakeItem{
		Source: "github", ExternalID: fmt.Sprintf("%s#%d", strings.ToLower(repository), i.Number),
		Author: author, Origin: fmt.Sprintf("%s #%d", repository, i.Number),
		URL: fmt.Sprintf("https://github.com/%s/issues/%d", repository, i.Number), Text: text,
	}, nil
}
