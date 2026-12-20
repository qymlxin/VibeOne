package host

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

type object = map[string]any
type problem struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (p *problem) Error() string { return p.Code }

var (
	invalid      = &problem{400, "invalid_input", "请求参数无效"}
	unauthorized = &problem{401, "unauthorized", "请提供有效凭据"}
	forbidden    = &problem{403, "forbidden", "没有所需权限"}
	missing      = &problem{404, "not_found", "资源不存在"}
	conflict     = &problem{409, "conflict", "当前状态不允许该操作"}
	tooLarge     = &problem{413, "too_large", "请求过大"}
	full         = &problem{429, "queue_full", "等待队列已满"}
	unavailable  = &problem{503, "unavailable", "服务暂不可用"}
	identifier   = regexp.MustCompile("^[a-zA-Z][a-zA-Z0-9_-]{0,47}$")
	uuid         = regexp.MustCompile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
	instanceName = regexp.MustCompile("^[a-zA-Z0-9_-]{1,64}$")
	keyName      = regexp.MustCompile("^[a-zA-Z0-9_]{1,128}$")
	leaseText    = regexp.MustCompile("^[0-9a-fA-F]{64}$")
	secret       = regexp.MustCompile("^[!-~]{32,}$")
)

// Validate the raw document before unmarshalling. encoding/json otherwise
// silently overwrites duplicate keys and accepts case-insensitive aliases.
func walk(d *json.Decoder, depth int, configKeys bool) error {
	if depth > 16 {
		return invalid
	}
	tok, err := d.Token()
	if err != nil || tok == nil {
		return invalid
	}
	switch val := tok.(type) {
	case json.Delim:
		if val != '{' && val != '[' {
			return invalid
		}
		seen := map[string]bool{}
		for d.More() {
			if val == '{' {
				key, e := d.Token()
				s, ok := key.(string)
				if e != nil || !ok || seen[s] || len(s) == 0 || s[0] < 'a' || s[0] > 'z' {
					return invalid
				}
				if len(seen) >= 64 {
					return invalid
				}
				if configKeys {
					switch s {
					case "users", "projects", "members", "name", "id", "key", "runnerKey", "role":
					default:
						return invalid
					}
				}
				seen[s] = true
			}
			if err := walk(d, depth+1, configKeys); err != nil {
				return err
			}
		}
		if _, err := d.Token(); err != nil {
			return invalid
		}
	case string:
		if strings.ContainsRune(val, 0) {
			return invalid
		}
	}
	return nil
}

// Go replaces lone UTF-16 surrogates. Reject them before writing any
// JSONB, where PostgreSQL would instead fail the transaction.
func validUnicode(raw []byte) bool {
	if !utf8.Valid(raw) {
		return false
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] != '\\' {
			continue
		}
		i++
		if i >= len(raw) || raw[i] != 'u' {
			continue
		}
		if i+4 >= len(raw) {
			return false
		}
		n, e := strconv.ParseUint(string(raw[i+1:i+5]), 16, 16)
		if e != nil {
			return false
		}
		i += 4
		if n < 0xd800 || n > 0xdfff {
			continue
		}
		if n > 0xdbff || i+6 >= len(raw) || string(raw[i+1:i+3]) != "\\u" {
			return false
		}
		low, e := strconv.ParseUint(string(raw[i+3:i+7]), 16, 16)
		if e != nil || low < 0xdc00 || low > 0xdfff {
			return false
		}
		i += 6
	}
	return true
}

func decode(raw []byte, dst any) error {
	if !validUnicode(raw) {
		return invalid
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	_, cfg := dst.(*config)
	if walk(d, 0, cfg) != nil {
		return invalid
	}
	if _, err := d.Token(); err != io.EOF {
		return invalid
	}
	d = json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(dst) != nil {
		return invalid
	}
	return nil
}

type fields map[string]json.RawMessage

func (f fields) allowed(keys ...string) bool {
	allowed := map[string]bool{}
	for _, key := range keys {
		allowed[key] = true
	}
	for k := range f {
		if !allowed[k] {
			return false
		}
	}
	return true
}

func (f fields) str(k string) string { var s string; _ = json.Unmarshal(f[k], &s); return s }
func (f fields) flag(k string) (bool, error) {
	var v bool
	if json.Unmarshal(f[k], &v) != nil {
		return false, invalid
	}
	return v, nil
}

func label(s string, max int) bool { return strings.TrimSpace(s) != "" && len(s) <= max }
func validName(v string) bool      { return label(v, 240) && strings.IndexFunc(v, unicode.IsControl) < 0 }
func engine(s string) bool         { return s == "codex" || s == "claude" }
func unique(a []string, max int, valid func(string) bool) bool {
	if len(a) == 0 || len(a) > max {
		return false
	}
	seen := map[string]bool{}
	for _, v := range a {
		if seen[v] || !valid(v) {
			return false
		}
		seen[v] = true
	}
	return true
}

type member struct {
	ID   string `json:"id"`
	Role string `json:"role"`
}

type project struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Members   []member `json:"members"`
	RunnerKey *string  `json:"runnerKey"`
}

type user struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Key  string `json:"key"`
}

type config struct {
	Users       []user    `json:"users"`
	Projects    []project `json:"projects"`
	credentials map[[32]byte]user
	runners     map[[32]byte]string
	configured  map[string]bool
	roles       map[string]map[string]string
}

func load(path string) (config, error) {
	var c config
	file, err := os.Open(path)
	if err != nil {
		return c, invalid
	}
	defer file.Close()
	b, err := io.ReadAll(io.LimitReader(file, (2<<20)+1))
	if err != nil || len(b) > 2<<20 || decode(b, &c) != nil || len(c.Users) == 0 || len(c.Projects) == 0 {
		return config{}, invalid
	}
	c.credentials = make(map[[32]byte]user)
	c.runners = make(map[[32]byte]string)
	c.configured = make(map[string]bool)
	c.roles = make(map[string]map[string]string)
	known := map[string]bool{}
	lookup := func(k string) ([32]byte, error) {
		val := os.Getenv(k)
		d := sha256.Sum256([]byte(val))
		if !keyName.MatchString(k) || len(val) > 4096 || !secret.MatchString(val) || c.credentials[d].ID != "" || c.runners[d] != "" {
			return d, invalid
		}
		return d, nil
	}
	for _, u := range c.Users {
		hash, e := lookup(u.Key)
		if e != nil || !identifier.MatchString(u.ID) || !validName(u.Name) || known[u.ID] {
			return config{}, invalid
		}
		c.credentials[hash] = u
		known[u.ID] = true
	}
	for _, p := range c.Projects {
		if !identifier.MatchString(p.ID) || !validName(p.Name) || c.roles[p.ID] != nil || len(p.Members) == 0 {
			return config{}, invalid
		}
		c.roles[p.ID] = make(map[string]string)
		for _, m := range p.Members {
			if !known[m.ID] || c.roles[p.ID][m.ID] != "" || (m.Role != "admin" && m.Role != "member" && m.Role != "viewer") {
				return config{}, invalid
			}
			c.roles[p.ID][m.ID] = m.Role
		}
		if p.RunnerKey != nil {
			hash, e := lookup(*p.RunnerKey)
			if e != nil {
				return config{}, invalid
			}
			c.runners[hash] = p.ID
			c.configured[p.ID] = true
		}
	}
	return c, nil
}

func problemOf(err error) *problem {
	var p *problem
	if errors.As(err, &p) {
		return p
	}
	return unavailable
}
