// Package domain contains the small set of types shared by HTTP, commands and integrations.
package domain

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

type Member struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Roles []string `json:"roles"`
}

func (m Member) Allowed(roles ...string) bool {
	if slices.Contains(m.Roles, "admin") {
		return true
	}
	for _, role := range roles {
		if slices.Contains(m.Roles, role) {
			return true
		}
	}
	return false
}

type Scope struct {
	Project string
	Member  Member
	Members []Member
}
type Result struct {
	ID          string `json:"id"`
	Version     int    `json:"version,omitempty"`
	Requirement string `json:"requirement,omitempty"`
	Type        string `json:"-"`
	Note        string `json:"-"`
}

type Problem struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *Problem) Error() string                  { return e.Code + ": " + e.Message }
func Fail(status int, code, message string) error { return &Problem{status, code, message} }

// NextID reserves a number only for the creation of a new requirement. Rollback
// releases it. Updates to existing requirements never lock this counter.
func NextID(ctx context.Context, tx pgx.Tx, project string) (string, error) {
	var n int64
	err := tx.QueryRow(ctx, `INSERT INTO vo_counters(project,n) VALUES($1,1)
 ON CONFLICT(project) DO UPDATE SET n=vo_counters.n+1 RETURNING n`, project).Scan(&n)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s-%d", project, n), nil
}

// ValidateJSON walks tokens before decoding so a duplicate key cannot override
// an earlier decision, including keys written with Unicode escapes.
func ValidateJSON(raw []byte) error {
	bad := Fail(400, "invalid_json", "请检查 JSON 编码、层级和重复字段")
	if !utf8.Valid(raw) || len(raw) > 512<<10 {
		return bad
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	var read func(int) bool
	read = func(depth int) bool {
		if depth > 64 {
			return false
		}
		token, err := d.Token()
		if err != nil {
			return false
		}
		switch token {
		case json.Delim('{'):
			keys := map[string]bool{}
			for d.More() {
				key, err := d.Token()
				k, ok := key.(string)
				if err != nil || !ok || keys[k] {
					return false
				}
				keys[k] = true
				if !read(depth + 1) {
					return false
				}
			}
			token, err = d.Token()
			return err == nil && token == json.Delim('}')
		case json.Delim('['):
			for d.More() {
				if !read(depth + 1) {
					return false
				}
			}
			token, err = d.Token()
			return err == nil && token == json.Delim(']')
		}
		return true
	}
	if !read(1) {
		return bad
	}
	if _, err := d.Token(); err != io.EOF {
		return bad
	}
	return nil
}
