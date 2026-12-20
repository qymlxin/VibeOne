// Package config validates the deployment policy before opening a listener.
// API and worker read the same policy but resolve disjoint sets of secrets.
package config

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
	"github.com/qymlxin/VibeOne/services/delivery/internal/integration"
	"github.com/qymlxin/VibeOne/services/delivery/internal/reviewassist"
)

type User struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Key  string `json:"key"`
}
type GitHub struct {
	Repository string `json:"repository"`
	Key        string `json:"key"`
}
type Subscription struct {
	ID     string   `json:"id"`
	URL    string   `json:"url"`
	Events []string `json:"events"`
	Key    string   `json:"key"`
}
type membership struct {
	ID    string   `json:"id"`
	Roles []string `json:"roles"`
}
type runnerSpec struct {
	Key        string   `json:"key"`
	Engines    []string `json:"engines"`
	DailyLimit int      `json:"dailyLimit"`
}
type projectSpec struct {
	Runner        *runnerSpec    `json:"runner"`
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Members       []membership   `json:"members"`
	IntakeKey     string         `json:"intakeKey"`
	GitHub        *GitHub        `json:"github"`
	Subscriptions []Subscription `json:"subscriptions"`
}
type Project struct {
	Runner                   [32]byte
	Engines                  []string
	DailyLimit               int
	ID, Name                 string
	Members                  []domain.Member
	Intake                   [32]byte
	Repository, GitHubSecret string
}

func (p *Project) Member(id string) (domain.Member, bool) {
	for _, m := range p.Members {
		if m.ID == id {
			return m, true
		}
	}
	return domain.Member{}, false
}

type Policy struct {
	Projects    map[string]*Project
	Order       []string
	Targets     map[string][]integration.Target
	Credentials map[[32]byte]string
	Names       map[string]string
}

func Load(path string, worker bool) (*Policy, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, errors.New("could not read VIBEONE_CONFIG")
	}
	return Parse(raw, os.Getenv, worker)
}

var (
	identifier  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`)
	projectID   = regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,31}$`)
	env         = regexp.MustCompile(`^[A-Z_][A-Z0-9_]{1,127}$`)
	repo        = regexp.MustCompile(`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`)
	permissions = []string{"viewer", "admin", "reviewer", "product", "operator", "developer"}
)

func Parse(raw []byte, lookup func(string) string, worker bool) (*Policy, error) {
	var spec struct {
		Users    []User        `json:"users"`
		Projects []projectSpec `json:"projects"`
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if domain.ValidateJSON(raw) != nil || d.Decode(&spec) != nil || len(spec.Users) == 0 || len(spec.Projects) == 0 {
		return nil, errors.New("invalid project configuration")
	}
	policy := &Policy{Projects: map[string]*Project{}, Targets: map[string][]integration.Target{}, Credentials: map[[32]byte]string{}, Names: map[string]string{}}
	names := map[string]bool{}
	seen := map[[32]byte]bool{}
	secret := func(name string, forWorker bool) (string, error) {
		if names[name] || !env.MatchString(name) || strings.HasPrefix(name, "VIBEONE_") {
			return "", errors.New("invalid or shared secret reference")
		}
		names[name] = true
		if worker != forWorker {
			return strings.Repeat("x", 32), nil
		}
		s := lookup(name)
		hash := sha256.Sum256([]byte(s))
		if len(s) < 32 || len(s) > 4096 || strings.ContainsAny(s, " \r\n\t") || seen[hash] {
			return "", fmt.Errorf("missing, repeated or invalid secret for %s", name)
		}
		seen[hash] = true
		return s, nil
	}
	for _, u := range spec.Users {
		if !identifier.MatchString(u.ID) || strings.TrimSpace(u.Name) == "" || len(u.Name) > 240 || policy.Names[u.ID] != "" {
			return nil, errors.New("invalid or repeated user")
		}
		token, err := secret(u.Key, false)
		if err != nil {
			return nil, err
		}
		if !worker {
			policy.Credentials[sha256.Sum256([]byte(token))] = u.ID
		}
		policy.Names[u.ID] = u.Name
	}
	for _, s := range spec.Projects {
		if !projectID.MatchString(s.ID) || strings.TrimSpace(s.Name) == "" || policy.Projects[s.ID] != nil || len(s.Members) == 0 {
			return nil, errors.New("invalid or repeated project")
		}
		p := &Project{ID: s.ID, Name: s.Name}
		members := map[string]bool{}
		for _, m := range s.Members {
			if policy.Names[m.ID] == "" || members[m.ID] || len(m.Roles) == 0 {
				return nil, errors.New("invalid or repeated member")
			}
			for i, role := range m.Roles {
				if !slices.Contains(permissions, role) || slices.Contains(m.Roles[:i], role) {
					return nil, errors.New("invalid role")
				}
			}
			p.Members = append(p.Members, domain.Member{ID: m.ID, Name: policy.Names[m.ID], Roles: m.Roles})
			members[m.ID] = true
		}
		if s.IntakeKey != "" {
			token, err := secret(s.IntakeKey, false)
			if err != nil {
				return nil, err
			}
			if !worker {
				p.Intake = sha256.Sum256([]byte(token))
			}
		}
		if r := s.Runner; r != nil {
			if !reviewassist.ValidSettings(p.ID, r.Engines, r.DailyLimit) {
				return nil, errors.New("invalid reviewer policy")
			}
			token, err := secret(r.Key, false)
			if err != nil {
				return nil, err
			}
			if !worker {
				p.Runner = sha256.Sum256([]byte(token))
				p.Engines = r.Engines
				p.DailyLimit = r.DailyLimit
			}
		}
		if g := s.GitHub; g != nil {
			if !repo.MatchString(g.Repository) {
				return nil, errors.New("invalid GitHub repository")
			}
			value, err := secret(g.Key, false)
			if err != nil {
				return nil, err
			}
			if !worker {
				p.Repository = g.Repository
				p.GitHubSecret = value
			}
		}
		ids := map[string]bool{}
		for _, sub := range s.Subscriptions {
			value, err := secret(sub.Key, true)
			if err != nil {
				return nil, err
			}
			t := integration.Target{ID: sub.ID, URL: sub.URL, Secret: value, Events: sub.Events}
			if ids[t.ID] || integration.ValidateTarget(t) != nil {
				return nil, errors.New("invalid or repeated subscription")
			}
			ids[t.ID] = true
			policy.Targets[s.ID] = append(policy.Targets[s.ID], t)
		}
		policy.Order = append(policy.Order, p.ID)
		policy.Projects[p.ID] = p
	}
	return policy, nil
}
