package integration

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"math/rand/v2"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type route struct{ project, plugin string }
type routes struct {
	projects, plugins []string
	targets           map[route]Target
}

func subscriptions(targets map[string][]Target) (routes, error) {
	r := routes{targets: make(map[route]Target)}
	for project, list := range targets {
		for _, t := range list {
			if err := ValidateTarget(t); err != nil {
				return routes{}, err
			}
			key := route{project, t.ID}
			if _, exists := r.targets[key]; exists || project == "" {
				return routes{}, errors.New("invalid or duplicate project subscription")
			}
			r.targets[key] = t
			r.projects = append(r.projects, project)
			r.plugins = append(r.plugins, t.ID)
		}
	}
	return r, nil
}

type job struct {
	route
	id, revision, lease string
	event               []byte
	attempt             int
}

// One autocommitted statement. The database clock owns leases across replicas.
// unnest zips the two arrays to preserve exact (project, plugin) pairs.
const claimSQL = `
WITH next AS (
 SELECT project,plugin,id FROM vo_outbox
 WHERE status IN ('queued','sending') AND next_at<=statement_timestamp()
   AND (project,plugin) IN (SELECT * FROM unnest($1::text[], $2::text[]))
 ORDER BY next_at,project,plugin,id
 FOR UPDATE SKIP LOCKED LIMIT 1
)
UPDATE vo_outbox o SET
 status=CASE WHEN attempts=5 THEN 'failed' ELSE 'sending' END,
 message=CASE WHEN attempts=5 THEN 'lease_expired' ELSE '' END,
 lease=CASE WHEN attempts<5 THEN gen_random_uuid() END,
 next_at=statement_timestamp()+interval '30 seconds',
 attempts=least(attempts+1,5), updated_at=statement_timestamp()
FROM next WHERE (o.project,o.plugin,o.id)=(next.project,next.plugin,next.id)
RETURNING o.project,o.plugin,o.id,o.target_sha256,coalesce(o.lease::text,''),o.event,o.attempts`

func claim(ctx context.Context, pool *pgxpool.Pool, r routes) (job, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	var j job
	err := pool.QueryRow(ctx, claimSQL, r.projects, r.plugins).Scan(&j.project, &j.plugin, &j.id, &j.revision, &j.lease, &j.event, &j.attempt)
	return j, err
}

var backoffSeconds = [...]int{10, 60, 300, 1800}

const changed = "configuration_changed"

func finish(ctx context.Context, pool *pgxpool.Pool, j job, delivered bool, reason string) error {
	state, delay := "failed", 0
	if delivered {
		state = "delivered"
	} else if reason != changed && j.attempt <= len(backoffSeconds) {
		state, delay = "queued", backoffSeconds[j.attempt-1]
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	// Losing the race to a new lease holder is an expected no-op.
	_, err := pool.Exec(ctx, `UPDATE vo_outbox SET status=$5, message=$6, lease=NULL,
		next_at=statement_timestamp()+make_interval(secs => $7::int), updated_at=statement_timestamp()
		WHERE project=$1 AND plugin=$2 AND id=$3 AND lease=$4::uuid
		  AND status='sending' AND next_at>clock_timestamp()`, j.project, j.plugin, j.id, j.lease, state, reason, delay)
	return err
}

func sender(limit int) *http.Client {
	transport := &http.Transport{
		MaxIdleConns: limit, MaxIdleConnsPerHost: limit, IdleConnTimeout: 30 * time.Second,
		TLSHandshakeTimeout: 5 * time.Second, MaxResponseHeaderBytes: 32 << 10,
		DisableCompression: true,
	}
	return &http.Client{
		Transport: transport, Timeout: 12 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// Match packages/plugin-sdk/src/events.ts. A retry reuses the exact payload and
// event ID but signs with the current timestamp and current key.
func deliver(ctx context.Context, client *http.Client, t Target, j job) (bool, string) {
	if t.revision() != j.revision {
		return false, changed
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.URL, bytes.NewReader(j.event))
	if err != nil {
		return false, changed
	}
	// Only the leased job may schedule retries.
	req.GetBody = nil
	ts := strconv.FormatInt(time.Now().Unix(), 10)
	mac := hmac.New(sha256.New, []byte(t.Secret))
	mac.Write([]byte(ts + "."))
	mac.Write(j.event)
	req.Header.Set("Content-Type", "application/cloudevents+json")
	req.Header.Set("X-VibeOne-Timestamp", ts)
	req.Header.Set("X-VibeOne-Signature", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	req.Header.Set("Idempotency-Key", j.id)
	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return false, "timeout"
		}
		return false, "connection_error"
	}
	defer resp.Body.Close()
	// Reuse HTTP/1 connections for small acknowledgements without reading
	// arbitrarily large content or persisting remote diagnostics.
	if resp.ContentLength >= 0 && resp.ContentLength <= 4096 {
		_, _ = io.CopyN(io.Discard, resp.Body, resp.ContentLength)
	}
	return resp.StatusCode >= 200 && resp.StatusCode < 300, "HTTP " + strconv.Itoa(resp.StatusCode)
}

// Run reserves a slot before claiming work. Only one poller per process
// touches the pool when idle. Outstanding requests are cancelled on shutdown
// and an uncommitted acknowledgement is recovered when its lease expires.
func Run(ctx context.Context, pool *pgxpool.Pool, targets map[string][]Target, concurrency int) error {
	if concurrency < 1 || concurrency > 64 {
		return errors.New("worker concurrency must be 1 to 64")
	}
	r, err := subscriptions(targets)
	if err != nil {
		return err
	}
	if len(r.targets) == 0 {
		<-ctx.Done()
		return nil
	}
	client := sender(concurrency)
	defer client.CloseIdleConnections()
	slots := make(chan struct{}, concurrency)
	var wg sync.WaitGroup
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	unavailable := errors.New("outbox storage unavailable")
	for ctx.Err() == nil {
		select {
		case <-ctx.Done():
			continue
		case slots <- struct{}{}:
		}
		j, err := claim(ctx, pool, r)
		if err != nil || j.lease == "" {
			<-slots
			if errors.Is(err, pgx.ErrNoRows) {
				select {
				case <-ctx.Done():
				case <-time.After(time.Duration(250+rand.IntN(250)) * time.Millisecond):
				}
			} else if err != nil {
				cancel(unavailable)
			}
			continue
		}
		wg.Go(func() {
			defer func() { <-slots }()
			ok, reason := deliver(ctx, client, r.targets[j.route], j)
			if ctx.Err() == nil && finish(ctx, pool, j, ok, reason) != nil {
				cancel(unavailable)
			}
		})
	}
	wg.Wait()
	if context.Cause(ctx) == unavailable {
		return unavailable
	}
	return nil
}
