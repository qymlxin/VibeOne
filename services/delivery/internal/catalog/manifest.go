package catalog

import (
	"bytes"
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

type Entry struct {
	ID         string         `json:"id"`
	Generation int            `json:"generation"`
	Enabled    bool           `json:"enabled"`
	Installed  *Package       `json:"installed,omitempty"`
	Candidate  *Package       `json:"candidate,omitempty"`
	Config     map[string]any `json:"config"`
}

type Package struct {
	Digest   string   `json:"digest"`
	Manifest Manifest `json:"manifest"`
}

type Manifest struct {
	ID          string           `json:"id"`
	Name        string           `json:"name"`
	Version     string           `json:"version"`
	Description string           `json:"description,omitempty"`
	Author      string           `json:"author,omitempty"`
	App         string           `json:"app"`
	Permissions []string         `json:"permissions"`
	Panels      []Contribution   `json:"panels"`
	Commands    []Contribution   `json:"commands,omitempty"`
	Config      map[string]Field `json:"config,omitempty"`
}

type Contribution struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

type Field struct {
	Type    string `json:"type"`
	Title   string `json:"title"`
	Default any    `json:"default"`
}

var (
	identifier    = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9_.-]{0,95}$`)
	version       = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$`)
	digestPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)
)

func invalid(message string) error  { return domain.Fail(400, "invalid_plugin", message) }
func conflict(message string) error { return domain.Fail(409, "plugin_conflict", message) }
func missing() error {
	return domain.Fail(404, "plugin_missing", "没有找到插件或已审查的版本")
}

func validID(id string) bool {
	return identifier.MatchString(id) && id != "constructor" && id != "prototype" && !strings.Contains(id, "..")
}

func plain(s string, limit int) bool {
	if utf8.RuneCountInString(s) > limit {
		return false
	}
	for _, r := range s {
		if r == utf8.RuneError || unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Zl, unicode.Zp) {
			return false
		}
	}
	return true
}

func label(s string) bool { return strings.TrimSpace(s) != "" && plain(s, 120) }

// ValidateJSON at each external entry point handles duplicates and depth. This
// second check rejects aliases (encoding/json folds case) and explicit nulls.
func object(raw []byte, into any, names ...string) bool {
	var values map[string]json.RawMessage
	if json.Unmarshal(raw, &values) != nil || values == nil {
		return false
	}
	for key, v := range values {
		if !slices.Contains(names, key) || bytes.Equal(v, []byte("null")) {
			return false
		}
	}
	return json.Unmarshal(raw, into) == nil
}

func (c *Contribution) UnmarshalJSON(raw []byte) error {
	type contribution Contribution
	if json.Unmarshal(raw, &c.ID) == nil {
		c.Title = c.ID
	} else if !object(raw, (*contribution)(c), "id", "title") {
		return invalid("请核对面板和命令声明")
	}
	if !validID(c.ID) || !label(c.Title) {
		return invalid("请核对面板和命令名称")
	}
	return nil
}

func (f *Field) UnmarshalJSON(raw []byte) error {
	type field Field
	if !object(raw, (*field)(f), "type", "title", "default") || !label(f.Title) || !f.valid(f.Default) {
		return invalid("请检查插件配置声明")
	}
	return nil
}

func (f Field) valid(value any) bool {
	switch v := value.(type) {
	case bool:
		return f.Type == "boolean"
	case string:
		return f.Type == "string" && plain(v, 240)
	default:
		return false
	}
}

func parseManifest(raw []byte) (Manifest, error) {
	var m Manifest
	if domain.ValidateJSON(raw) != nil ||
		!object(raw, &m, "id", "name", "version", "description", "author", "app", "permissions", "panels", "commands", "config") ||
		!validID(m.ID) || !label(m.Name) || !plain(m.Description, 512) || !plain(m.Author, 120) ||
		len(m.Version) > 80 || !version.MatchString(m.Version) || m.App != "app.mjs" ||
		(!slices.Equal(m.Permissions, []string{"workspace.read"}) && !slices.Equal(m.Permissions, []string{"workspace.read", "review.assist"})) || len(m.Panels) == 0 ||
		len(m.Panels)+len(m.Commands) > 32 || len(m.Config) > 32 {
		return Manifest{}, invalid("不支持的插件清单、入口、权限或配置")
	}
	used := map[string]bool{}
	for _, group := range [][]Contribution{m.Panels, m.Commands} {
		for _, c := range group {
			if used[c.ID] {
				return Manifest{}, invalid("面板与命令编号不能重复")
			}
			used[c.ID] = true
		}
	}
	for key := range m.Config {
		if !validID(key) {
			return Manifest{}, invalid("请核对插件配置项名称")
		}
	}
	return m, nil
}

func (m Manifest) settings(input map[string]any) (map[string]any, error) {
	result := make(map[string]any, len(m.Config))
	for key, field := range m.Config {
		result[key] = field.Default
	}
	for key, value := range input {
		if field, ok := m.Config[key]; !ok || !field.valid(value) {
			return nil, invalid("插件配置项未声明、类型不匹配或内容过长")
		}
		result[key] = value
	}
	return result, nil
}
