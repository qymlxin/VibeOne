package host

import (
	"encoding/json"
	"slices"
	"strings"
	"unicode"
)

func cleanText(s string) bool {
	return strings.IndexFunc(s, func(c rune) bool {
		return unicode.IsControl(c) || c >= '\u202a' && c <= '\u202e' || c >= '\u2066' && c <= '\u2069'
	}) == -1
}
func changePath(s string) bool {
	if !label(s, 512) || !cleanText(s) || strings.ContainsAny(s, "\\:") {
		return false
	}
	for _, part := range strings.Split(s, "/") {
		name := strings.ToLower(part)
		if name == "" || strings.TrimSpace(part) != part || strings.HasPrefix(name, ".") ||
			slices.Contains([]string{"credentials", "credentials.json", "id_rsa", "id_ed25519"}, name) {
			return false
		}
		for _, ext := range []string{".pem", ".key", ".p12", ".pfx", ".jks"} {
			if strings.HasSuffix(name, ext) {
				return false
			}
		}
	}
	return true
}

func questionList(f fields) ([]fields, bool) {
	var questions []fields
	if !f.allowed("tool", "id", "questions") || json.Unmarshal(f["questions"], &questions) != nil || len(questions) < 1 || len(questions) > 4 {
		return nil, false
	}
	seen := make(map[string]bool)
	for _, q := range questions {
		title := q.str("question")
		if !q.allowed("question", "multiSelect", "options") || !label(title, 1024) || !cleanText(title) || seen[title] {
			return nil, false
		}
		seen[title] = true
		if _, err := q.flag("multiSelect"); err != nil {
			return nil, false
		}
		var options []fields
		if json.Unmarshal(q["options"], &options) != nil || len(options) < 2 || len(options) > 4 {
			return nil, false
		}
		names := make(map[string]bool)
		for _, option := range options {
			name := option.str("label")
			var detail string
			if !option.allowed("label", "description") || !label(name, 160) || !cleanText(name) || names[name] ||
				json.Unmarshal(option["description"], &detail) != nil || len(detail) > 512 || !cleanText(detail) {
				return nil, false
			}
			names[name] = true
		}
	}
	return questions, true
}

func validPrompt(f fields) bool {
	if !uuid.MatchString(f.str("id")) {
		return false
	}
	switch f.str("tool") {
	case "Edit", "Write":
		var size, old uint32
		all, err := f.flag("all")
		return f.allowed("tool", "id", "path", "bytes", "removed", "all") && changePath(f.str("path")) && err == nil &&
			json.Unmarshal(f["bytes"], &size) == nil && size <= 1<<20 && json.Unmarshal(f["removed"], &old) == nil && old <= 1<<20 &&
			(f.str("tool") == "Edit" || old == 0 && !all)
	case "AskUserQuestion":
		_, valid := questionList(f)
		return valid
	}
	return false
}

func decision(prompt fields, allow bool, answers json.RawMessage) (object, error) {
	result := object{"id": prompt.str("id"), "allow": allow}
	if !allow || prompt.str("tool") != "AskUserQuestion" {
		if answers != nil {
			return nil, invalid
		}
		return result, nil
	}
	questions, ok := questionList(prompt)
	var values []fields
	if !ok || json.Unmarshal(answers, &values) != nil || len(values) != len(questions) {
		return nil, invalid
	}
	for i, answer := range values {
		if len(answer) != 1 || !answer.allowed("text", "choices") {
			return nil, invalid
		}
		if text := answer.str("text"); answer["text"] != nil {
			if !label(text, 1024) || !cleanText(text) {
				return nil, invalid
			}
			continue
		}
		var indexes []uint16
		var options []fields
		multi, err := questions[i].flag("multiSelect")
		if err != nil || json.Unmarshal(questions[i]["options"], &options) != nil ||
			json.Unmarshal(answer["choices"], &indexes) != nil || len(indexes) == 0 || len(indexes) > len(options) || !multi && len(indexes) != 1 {
			return nil, invalid
		}
		for j, n := range indexes {
			if int(n) >= len(options) || slices.Contains(indexes[:j], n) {
				return nil, invalid
			}
		}
	}
	result["answers"] = answers
	return result, nil
}
