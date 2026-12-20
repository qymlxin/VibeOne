package config

import (
	"strings"
	"testing"
)

func TestPrivileges(t *testing.T) {
	policy := `{"users":[{"id":"dev","name":"Dev","key":"VO_KEY"}],"projects":[{"id":"VO","name":"Project","intakeKey":"VO_IN","members":[{"id":"dev","roles":["developer"]}],"subscriptions":[{"id":"a","url":"https://example.org/hook","key":"VO_OUT","events":["review"]}]}]}`
	lookup := func(name string) string { return strings.Repeat(name, 8) }
	for _, worker := range []bool{false, true} {
		p, err := Parse([]byte(policy), func(name string) string {
			if worker != (name == "VO_OUT") {
				t.Fatalf("wrong process read %s", name)
			}
			return lookup(name)
		}, worker)
		if err != nil || (len(p.Credentials) == 0) != worker {
			t.Fatalf("worker %v: %v", worker, err)
		}
		for _, pair := range [][2]string{{"VO_IN", "VO_KEY"}, {"dev\",\"roles", "x\",\"roles"}, {"developer", "root"}, {"VO_OUT", "VO_KEY"}, {"https://", "http://"}} {
			if _, err = Parse([]byte(strings.Replace(policy, pair[0], pair[1], 1)), lookup, worker); err == nil {
				t.Fatal(pair)
			}
		}
	}
}

func TestReviewCredentials(t *testing.T) {
	const doc = `{"users":[{"id":"dev","name":"Dev","key":"VO_KEY"}],"projects":[{"id":"VO","name":"Project","runner":{"key":"VO_RUN","dailyLimit":5,"engines":["codex","claude"]},"members":[{"id":"dev","roles":["developer"]}]}]}`
	lookup := func(name string) string { return strings.Repeat(name, 8) }
	p, err := Parse([]byte(doc), lookup, false)
	if err != nil || p.Projects["VO"].DailyLimit != 5 || p.Projects["VO"].Runner == [32]byte{} {
		t.Fatal("missing policy", err)
	}
	if _, ok := p.Credentials[p.Projects["VO"].Runner]; ok {
		t.Fatal("machine accepted as user")
	}
	w, err := Parse([]byte(doc), func(s string) string { t.Fatalf("reading API secret %s", s); return "" }, true)
	if err != nil || len(w.Projects["VO"].Engines) != 0 {
		t.Fatal(err)
	}
	for _, pair := range [][2]string{{"VO_RUN", "VO_KEY"}, {"codex", "unknown"}, {"codex", "claude"}, {"dailyLimit\":5", "dailyLimit\":0"}, {"dailyLimit\":5", "dailyLimit\":10001"}, {`"VO"`, `"VO_12"`}} {
		if _, err := Parse([]byte(strings.Replace(doc, pair[0], pair[1], 1)), lookup, false); err == nil {
			t.Error(pair)
		}
	}
}
