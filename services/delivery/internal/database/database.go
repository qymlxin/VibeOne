// Package database owns PostgreSQL connections and transactional migrations.
package database

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qymlxin/VibeOne/services/delivery/internal/catalog"
	"github.com/qymlxin/VibeOne/services/delivery/internal/integration"
	"github.com/qymlxin/VibeOne/services/delivery/internal/reviewassist"
)

//go:embed schema.sql
var schema string

//go:embed projections.sql
var projections string

func Open(ctx context.Context, dsn string, size int32) (*pgxpool.Pool, error) {
	if dsn == "" || size < 1 || size > 128 {
		return nil, errors.New("missing database URL or invalid pool size")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, errors.New("invalid database connection settings")
	}
	cfg.MaxConns = size
	cfg.ConnConfig.ConnectTimeout = 4 * time.Second
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "12000"
	cfg.ConnConfig.RuntimeParams["idle_in_transaction_session_timeout"] = "15000"
	cfg.ConnConfig.RuntimeParams["timezone"] = "UTC"
	return pgxpool.NewWithConfig(ctx, cfg)
}

//go:embed queue.sql
var queue string

var migrations = []string{schema + integration.Schema, projections, catalog.Schema, queue, reviewassist.Schema}

func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(86577116);
   CREATE TABLE IF NOT EXISTS vo_schema(version integer PRIMARY KEY)`); err != nil {
			return err
		}
		var version int
		if err := tx.QueryRow(ctx, "SELECT COALESCE(max(version),0) FROM vo_schema").Scan(&version); err != nil {
			return err
		}
		steps := migrations
		if version > len(steps) {
			return errors.New("database is newer than this service")
		}
		for i := version; i < len(steps); i++ {
			if _, err := tx.Exec(ctx, steps[i]); err != nil {
				return fmt.Errorf("migration %d: %w", i+1, err)
			}
			if _, err := tx.Exec(ctx, "INSERT INTO vo_schema VALUES ($1)", i+1); err != nil {
				return err
			}
		}
		return nil
	})
}
func Ready(ctx context.Context, pool *pgxpool.Pool) error {
	var ok bool
	if err := pool.QueryRow(ctx, "SELECT max(version)=$1 FROM vo_schema", len(migrations)).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return errors.New("schema version mismatch")
	}
	return nil
}
