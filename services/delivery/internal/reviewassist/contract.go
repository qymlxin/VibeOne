package reviewassist

import (
	"encoding/json"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

type Policy struct {
	Project, Origin string
	Engines         []string
	DailyLimit      int
	Members         []domain.Member
}

var (
	projectID     = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,11}$`)
	requirementID = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]*$`)
	instanceID    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`)
	uuid          = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$`)
	objectID      = regexp.MustCompile(`^(?:[a-f0-9]{40}|[a-f0-9]{64})$`)
	secret        = regexp.MustCompile(`(?i)(-----BEGIN [A-Z ]*PRIVATE KEY-----|\bbearer\s+[A-Za-z0-9._~-]{8,}|\b(sk-|gh[pousr]_|github_pat_)[a-z0-9_-]{12,}|\b(OPENAI_API_KEY|ANTHROPIC_API_KEY|VIBEONE_RUNNER_TOKEN)\s*[:=])`)
	invalid       = domain.Fail(400, "invalid_run", "请检查辅助评审参数")
	disabled      = domain.Fail(403, "runner_disabled", "项目未启用辅助评审")
	forbidden     = domain.Fail(403, "forbidden", "无权执行此操作")
	busy          = domain.Fail(409, "active_run", "请等待辅助评审结束或先取消")
	lost          = domain.Fail(409, "lease_lost", "执行租约已失效")
)

func enginesValid(engines []string) bool {
	return len(engines) >= 1 && len(engines) <= 2 && (len(engines) == 1 || engines[0] != engines[1]) &&
		!slices.ContainsFunc(engines, func(e string) bool { return e != "codex" && e != "claude" })
}

// ValidSettings checks the restrictions shared by the worker and the server.
func ValidSettings(project string, engines []string, limit int) bool {
	return projectID.MatchString(project) && limit >= 1 && limit <= 10000 && enginesValid(engines)
}
func (p Policy) valid() bool {
	u, err := url.Parse(p.Origin)
	return err == nil && u.Hostname() != "" && u.User == nil && p.Origin == u.Scheme+"://"+u.Host &&
		(u.Scheme == "https" || u.Scheme == "http" && slices.Contains([]string{"localhost", "127.0.0.1", "::1"}, u.Hostname())) &&
		ValidSettings(p.Project, p.Engines, p.DailyLimit) && len(p.Members) > 0
}
func (p Policy) eligible(id string) bool {
	for _, member := range p.Members {
		if member.ID == id && id != "" {
			return member.Allowed("reviewer", "developer")
		}
	}
	return false
}
func (p Policy) accepts(id string) bool {
	return strings.HasPrefix(id, p.Project+"-") && requirementID.MatchString(id) && len(id) <= 128
}
func sized(s string, min, max int) bool {
	n := 0
	for _, r := range s {
		if r == 0 {
			return false
		}
		n += utf16.RuneLen(r)
	}
	return n >= min && n <= max
}

// Decode exact, case-sensitive keys. The host's duplicate-key check runs at
// the entry point. A trailing '?' marks an optional field, never a JSON null.
type shape map[string]any

func exact(raw []byte, spec shape) bool {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || fields == nil {
		return false
	}
	for name, dst := range spec {
		key := strings.TrimSuffix(name, "?")
		v, ok := fields[key]
		if !ok && key != name {
			continue
		}
		if !ok || string(v) == "null" || json.Unmarshal(v, dst) != nil {
			return false
		}
		delete(fields, key)
	}
	return len(fields) == 0
}

type request struct {
	kind, id, role, engine, instruction string
	version                             int
}

func command(raw []byte, p Policy) (request, error) {
	var r request
	if domain.ValidateJSON(raw) != nil {
		return r, invalid
	}
	if exact(raw, shape{"type": &r.kind, "id": &r.id}) && r.kind == "run.cancel" && uuid.MatchString(r.id) {
		return r, nil
	}
	var note *string
	if !exact(raw, shape{"type": &r.kind, "id": &r.id, "version": &r.version, "role": &r.role, "engine": &r.engine, "instruction?": &note}) ||
		r.kind != "run.queue" || !p.accepts(r.id) || r.version < 1 || r.role != "reviewer" || !slices.Contains(p.Engines, r.engine) {
		return r, invalid
	}
	if note != nil {
		r.instruction = strings.TrimSpace(*note)
		if !sized(r.instruction, 1, 2400) || secret.MatchString(r.instruction) {
			return r, invalid
		}
	}
	return r, nil
}

type poll struct {
	instance string
	engines  []string
}

func parsePoll(raw []byte, p Policy) (poll, error) {
	var v poll
	readOnly := true
	if !exact(raw, shape{"instance": &v.instance, "engines": &v.engines, "readOnly?": &readOnly}) ||
		!instanceID.MatchString(v.instance) || !enginesValid(v.engines) {
		return v, invalid
	}
	if !readOnly || slices.ContainsFunc(v.engines, func(s string) bool { return !slices.Contains(p.Engines, s) }) {
		return v, domain.Fail(409, "worker_policy_changed", "执行器与当前只读策略不一致")
	}
	return v, nil
}

type step struct {
	Tag  string    `json:"tag"`
	Text string    `json:"text"`
	At   time.Time `json:"at"`
}

var progress = map[string]string{
	"start": "已启动评审", "read": "查看文件", "command": "执行只读检查", "message": "生成建议", "other": "正在处理", "edit": "收到编辑事件",
}

type receipt struct {
	id, lease, status, failure, summary string
	steps                               []step
}

func parseReceipt(raw []byte, finish bool) (receipt, error) {
	var r receipt
	var entries []json.RawMessage
	var completion json.RawMessage
	fields := shape{"id": &r.id, "lease": &r.lease, "steps": &entries}
	if finish {
		fields["completion"] = &completion
	}
	if !exact(raw, fields) || !uuid.MatchString(r.id) || !sized(r.lease, 32, 128) || len(entries) > 30 {
		return r, invalid
	}
	for _, entry := range entries {
		var tag, text string
		if !exact(entry, shape{"tag": &tag, "text": &text}) || progress[tag] == "" || !sized(text, 1, 180) {
			return r, invalid
		}
		r.steps = append(r.steps, step{Tag: tag, Text: progress[tag]})
	}
	if !finish {
		return r, nil
	}
	if exact(completion, shape{"status": &r.status, "error": &r.failure}) {
		if r.status == "failed" && slices.Contains([]string{"sdk_error", "invalid_output", "workspace_error", "checkout_changed", "timeout", "cancelled", "credentials", "interrupted"}, r.failure) {
			return r, nil
		}
		return r, invalid
	}
	var result, checkpoint, usage json.RawMessage
	var changes []json.RawMessage
	var diff, base, tree string
	var files int64
	if !exact(completion, shape{"status": &r.status, "result": &result}) || r.status != "succeeded" ||
		!exact(result, shape{"checkpoint": &checkpoint, "summary": &r.summary, "changes?": &changes, "diff?": &diff, "usage?": &usage}) ||
		!exact(checkpoint, shape{"base": &base, "tree": &tree, "files": &files}) || !objectID.MatchString(base) || !objectID.MatchString(tree) ||
		len(base) != len(tree) || files < 0 || files > 1<<53-1 || len(changes) > 200 || !sized(diff, 0, 64000) {
		return r, invalid
	}
	for _, entry := range changes {
		var s *string
		if json.Unmarshal(entry, &s) != nil || s == nil || !sized(*s, 0, 400) {
			return r, invalid
		}
	}
	if usage != nil {
		var input, output int64
		if !exact(usage, shape{"input": &input, "output": &output}) || min(input, output) < 0 || max(input, output) > 1<<53-1 {
			return r, invalid
		}
	}
	r.summary = strings.TrimSpace(r.summary)
	if !sized(r.summary, 1, 12000) {
		return r, invalid
	}
	if strings.Contains(r.summary, r.lease) || secret.MatchString(r.summary) {
		r.status, r.failure, r.summary = "failed", "invalid_output", ""
	}
	return r, nil
}
