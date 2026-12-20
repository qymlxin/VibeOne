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
