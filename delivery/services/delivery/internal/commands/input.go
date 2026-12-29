package commands

import (
	"bytes"
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

var identifier = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`)

func invalid(message string) error  { return domain.Fail(400, "invalid_input", message) }
func denied(message string) error   { return domain.Fail(403, "forbidden", message) }
func conflict(message string) error { return domain.Fail(409, "conflict", message) }
func missing() error                { return domain.Fail(404, "not_found", "项目内未找到记录") }

type command struct {
	Type        string          `json:"type"`
	ID          string          `json:"id"`
	Version     int             `json:"version"`
	Value       json.RawMessage `json:"value"`
	Text        string          `json:"text"`
	Author      string          `json:"author"`
	Origin      string          `json:"origin"`
	Items       []string        `json:"items"`
	TaskID      string          `json:"taskId"`
	Status      string          `json:"status"`
	Evidence    string          `json:"evidence"`
	Criterion   int             `json:"criterion"`
	Verdict     string          `json:"verdict"`
	Outcome     string          `json:"outcome"`
	Reason      string          `json:"reason"`
	Reopened    []string        `json:"reopened"`
	Environment string          `json:"environment"`
	Artifact    string          `json:"artifact"`
	Fallback    string          `json:"fallback"`
	Strategy    string          `json:"strategy"`
	Attempt     string          `json:"attempt"`
	Success     bool            `json:"success"`
}

// A question mark indicates an optional field. Every other field must be present,
// including false receipts, priority zero and the first acceptance criterion.
var fields = map[string]string{
	"intake.add":          "text author? origin?",
	"intake.link":         "id version items",
	"intake.dismiss":      "items reason",
	"intake.restore":      "items",
	"comment.add":         "id text",
	"requirement.create":  "items value",
	"requirement.update":  "id version value",
	"requirement.confirm": "id version",
	"design.save":         "id version value",
	"task.save":           "id version taskId? value",
	"task.remove":         "id version taskId",
	"task.move":           "id version taskId status evidence?",
	"review.submit":       "id version evidence?",
	"review.check":        "id version criterion verdict evidence",
	"review.decide":       "id version outcome reason reopened?",
	"release.plan":        "id version environment artifact fallback strategy",
	"release.decide":      "id version outcome reason",
	"release.rework":      "id version reason",
	"release.dispatch":    "id version",
	"release.receipt":     "id version attempt success evidence",
	"release.rollback":    "id version reason",
	"release.close":       "id version evidence",
}

// encoding/json accepts duplicate and case-insensitive keys by default. Validate
// the exact object shape before binding decisions and approvals to a revision.
func shape(raw []byte, spec string) bool {
	want := make(map[string]bool)
	for _, name := range strings.Fields(spec) {
		want[strings.TrimSuffix(name, "?")] = !strings.HasSuffix(name, "?")
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	if open, err := d.Token(); err != nil || open != json.Delim('{') {
		return false
	}
	for d.More() {
		token, err := d.Token()
		if err != nil {
			return false
		}
		key, ok := token.(string)
		if !ok {
			return false
		}
		if _, allowed := want[key]; !allowed {
			return false
		}
		delete(want, key)
		var v json.RawMessage
		if d.Decode(&v) != nil || bytes.Equal(v, []byte("null")) {
			return false
		}
		if v[0] == '[' {
			// Nulls in arrays otherwise decode as the element's zero value.
			var elements []json.RawMessage
			if json.Unmarshal(v, &elements) != nil {
				return false
			}
			for _, e := range elements {
				if bytes.Equal(e, []byte("null")) {
					return false
				}
			}
		}
	}
	for _, required := range want {
		if required {
			return false
		}
	}
	return true // caller has already run json.Unmarshal on the entire input
}

// Match the web client's UTF-16 length budget. Require some visible text in
// evidence fields, and reject NUL and controls before trimming.
func clean(s *string, limit int, singleLine bool) bool {
	visible := false
	for _, r := range *s {
		if r == utf8.RuneError || (unicode.IsControl(r) && (singleLine || !strings.ContainsRune("\t\r\n", r))) {
			return false
		}
		if !unicode.IsSpace(r) && !unicode.Is(unicode.Cf, r) && !unicode.Is(unicode.Other_Default_Ignorable_Code_Point, r) && !unicode.Is(unicode.Variation_Selector, r) {
			visible = true
		}
	}
	*s = strings.TrimSpace(*s)
	for _, r := range *s {
		limit--
		if r > 0xffff {
			limit--
		}
	}
	return visible && limit >= 0
}

func validIDs(ids []string, max int) bool {
	if len(ids) > max {
		return false
	}
	for i, id := range ids {
		if !identifier.MatchString(id) || slices.Contains(ids[:i], id) {
			return false
		}
	}
	return true
}

func decode(raw []byte) (command, error) {
	var c command
	if !utf8.Valid(raw) || json.Unmarshal(raw, &c) != nil || c.Type == "" {
		return c, invalid("请使用完整的 JSON 命令")
	}
	spec, ok := fields[c.Type]
	if !ok {
		return c, domain.Fail(400, "unsupported_command", "分布式服务尚不支持此命令")
	}
	if !shape(raw, "type "+spec) {
		return c, invalid("命令含缺失、多余或重复字段")
	}
	if (strings.Contains(spec, "id ") && !identifier.MatchString(c.ID)) ||
		(strings.Contains(spec, "version") && c.Version < 1) ||
		(strings.Contains(spec, "taskId") && (c.Type != "task.save" || c.TaskID != "") && !identifier.MatchString(c.TaskID)) {
		return c, invalid("请检查编号与版本")
	}
	if !validIDs(c.Items, 30) || (strings.Contains(spec, "items") && c.Type != "requirement.create" && len(c.Items) == 0) {
		return c, invalid("请检查收件范围，最多选择 30 项不同收件")
	}
	if !validIDs(c.Reopened, 100) {
		return c, invalid("请检查重开的任务范围")
	}
	if c.Evidence != "" && !clean(&c.Evidence, 2400, false) {
		return c, invalid("请提供有效证据")
	}
	if strings.Contains(spec, "reason") && !clean(&c.Reason, 2400, false) {
		return c, invalid("请提供理由")
	}
	if strings.Contains(spec, "outcome") && c.Outcome != "approve" && c.Outcome != "return" {
		return c, invalid("请明确通过或退回")
	}
	return c, nil
}

func (c command) definition(scope domain.Scope) (definition, error) {
	var d definition
	if json.Unmarshal(c.Value, &d) != nil || !shape(c.Value, "title description owner criteria priority due?") ||
		!clean(&d.Title, 180, true) || !clean(&d.Description, 12000, false) || d.Priority < 0 || d.Priority > 3 ||
		len(d.Criteria) < 1 || len(d.Criteria) > 30 {
		return d, invalid("请核对标题、说明、优先级与验收标准")
	}
	for i := range d.Criteria {
		if !clean(&d.Criteria[i], 2400, false) {
			return d, invalid("请提供有效的验收标准")
		}
	}
	if d.Due != "" {
		if date, err := time.Parse(time.DateOnly, d.Due); err != nil || date.Year() < 1 {
			return d, invalid("请核对截止日期")
		}
	}
	if !member(scope, d.Owner).Allowed("product", "developer", "reviewer", "operator") {
		return d, invalid("请选择有权协调需求的项目成员")
	}
	return d, nil
}

func member(scope domain.Scope, id string) domain.Member {
	for _, m := range scope.Members {
		if m.ID == id {
			return m
		}
	}
	return domain.Member{}
}
