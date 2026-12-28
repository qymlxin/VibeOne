package database

import (
	"context"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
	"os"
	"sync"
	"testing"
)

func TestParallelMigration(t *testing.T) {
	dsn := os.Getenv("VIBEONE_TEST_DSN")
	if dsn == "" {
		t.Skip("provide isolated VIBEONE_TEST_DSN")
	}
	ctx := t.Context()
	pool, err := Open(ctx, dsn, 4)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			if e := Migrate(ctx, pool); e != nil {
				t.Error(e)
			}
		})
	}
	wg.Wait()
	if err := Ready(ctx, pool); err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	for _, w := range []string{"MIGTEST-1", "MIGTEST-2"} {
		got, err := domain.NextID(ctx, tx, "MIGTEST")
		if err != nil || got != w {
			t.Fatalf("counter: %s, %v", got, err)
		}
	}
}
