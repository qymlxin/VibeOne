package domain

import (
	"strings"
	"testing"
)

func TestValidate(t *testing.T) {
	for _, s := range []string{`{"x":1,"\u0078":2}`, `[{"a":null,"a":true}]`, `{}{}`, `{}]`, `"x" null`, "", string([]byte{0xff}), strings.Repeat("[", 65) + strings.Repeat("]", 65)} {
		if ValidateJSON([]byte(s)) == nil {
			t.Errorf("accepted %q", s)
		}
	}
	if err := ValidateJSON([]byte(`{"foo":[{},{"foo":1.2},true,false,null,"字"]}`)); err != nil {
		t.Fatal(err)
	}
	if (Member{Roles: []string{"viewer"}}).Allowed("reviewer") || !(Member{Roles: []string{"admin"}}).Allowed("reviewer") {
		t.Fatal("role mismatch")
	}
}
