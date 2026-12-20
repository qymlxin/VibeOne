package main

import (
	"testing"
)

func TestRejectPublicPlaintextBeforeOpeningStorage(t *testing.T) {
	t.Setenv("CHAT_DATABASE_URL", "")
	t.Setenv("CHAT_LISTEN", "0.0.0.0:4320")
	t.Setenv("CHAT_ORIGIN", "http://127.0.0.1:4320")
	if err := run(t.Context()); err == nil || err.Error() != "non-loopback HTTP is disabled" {
		t.Fatal("unexpected listener policy")
	}
}
