package host

import (
	"context"
	"math/big"
	"time"
)

// The only node values allowed out of the snapshot are known engine names.
// No provider handle, request, title, command or message is selected.
const diagnosticSQL = `SELECT
  (SELECT max(version) FROM chat_migrations),
  (SELECT count(*) FROM chat_agents WHERE project=$1),
  (SELECT count(*) FROM chat_sessions WHERE project=$1),
  (SELECT count(*) FROM chat_sessions WHERE project=$1 AND archived),
  floor(extract(epoch FROM statement_timestamp())/86400)::bigint,
  coalesce($2 AND seen_at>statement_timestamp()-interval '45 seconds' AND 'codex'=ANY(engines),false),
  coalesce($2 AND seen_at>statement_timestamp()-interval '45 seconds' AND 'claude'=ANY(engines),false)
  FROM chat_projects WHERE project=$1`

// Fold everything outside the 30 UTC dates into one group per engine.
// PostgreSQL promotes sum(bigint) to exact numeric. Read its decimal text.
const metricsSQL = `SELECT a.engine,
  CASE WHEN t.created/86400000 BETWEEN $2::bigint-29 AND $2
  THEN t.created/86400000 ELSE -1 END,
  count(*) FILTER(WHERE t.status='queued'),
  count(*) FILTER(WHERE t.status='running'),
  count(*) FILTER(WHERE t.status='cancelling'),
  count(*) FILTER(WHERE t.status='cancelled'),
  count(*) FILTER(WHERE t.status='failed'),
  count(*) FILTER(WHERE t.status='interrupted'),
  count(*) FILTER(WHERE t.status='succeeded'),
  count(*) FILTER(WHERE t.error='context_error'),
  count(t.usage),
  coalesce(sum((t.usage->>'input')::bigint),0)::text,
  coalesce(sum((t.usage->>'output')::bigint),0)::text
  FROM chat_turns t JOIN chat_agents a ON (a.project,a.id)=(t.project,t.agent)
  WHERE t.project=$1 GROUP BY 1,2`

type metrics struct {
	queued, running, cancelling, cancelled, failed, interrupted, succeeded int64
	contextErrors, reported                                                int64
	input, output                                                          big.Int
}

func (m *metrics) add(other *metrics) {
	m.queued += other.queued
	m.running += other.running
	m.cancelling += other.cancelling
	m.cancelled += other.cancelled
	m.failed += other.failed
	m.interrupted += other.interrupted
	m.succeeded += other.succeeded
	m.contextErrors += other.contextErrors
	m.reported += other.reported
	m.input.Add(&m.input, &other.input)
	m.output.Add(&m.output, &other.output)
}

func (m *metrics) value() object {
	return object{
		"turns":  m.queued + m.running + m.cancelling + m.cancelled + m.failed + m.interrupted + m.succeeded,
		"queued": m.queued, "running": m.running, "cancelling": m.cancelling,
		"cancelled": m.cancelled, "failed": m.failed, "interrupted": m.interrupted,
		"succeeded": m.succeeded, "contextErrors": m.contextErrors, "reported": m.reported,
		"input": m.input.String(), "output": m.output.String(),
	}
}

func (t txProject) insights(ctx context.Context, members int, configured bool) (object, error) {
	var schema, agents, sessions, archived, today int64
	var codex, claude bool
	if err := t.QueryRow(ctx, diagnosticSQL, t.project, configured).Scan(&schema, &agents, &sessions, &archived, &today, &codex, &claude); err != nil {
		return nil, err
	}
	live := []string{}
	if codex {
		live = append(live, "codex")
	}
	if claude {
		live = append(live, "claude")
	}
	rows, err := t.Query(ctx, metricsSQL, t.project, today)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var total, last7, last30 metrics
	var days [30]metrics
	engines := map[string]*metrics{"codex": {}, "claude": {}}
	for rows.Next() {
		var part metrics
		var engine, input, output string
		var day int64
		if err := rows.Scan(&engine, &day, &part.queued, &part.running, &part.cancelling,
			&part.cancelled, &part.failed, &part.interrupted, &part.succeeded, &part.contextErrors,
			&part.reported, &input, &output); err != nil {
			return nil, err
		}
		_, okIn := part.input.SetString(input, 10)
		_, okOut := part.output.SetString(output, 10)
		if engines[engine] == nil || !okIn || !okOut || part.input.Sign() < 0 || part.output.Sign() < 0 {
			return nil, unavailable
		}
		total.add(&part)
		engines[engine].add(&part)
		if age := today - day; age >= 0 && age < 30 {
			days[29-age].add(&part)
			last30.add(&part)
			if age < 7 {
				last7.add(&part)
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	trend := make([]object, len(days))
	for i := range days {
		trend[i] = days[i].value()
		trend[i]["date"] = time.Unix((today-29+int64(i))*86400, 0).UTC().Format(time.DateOnly)
	}
	return object{
		"schemaVersion": schema, "members": members, "agents": agents, "sessions": sessions, "archived": archived,
		"node": object{"online": len(live) > 0, "engines": live}, "total": total.value(), "last7": last7.value(), "last30": last30.value(),
		"days": trend, "engines": object{"codex": engines["codex"].value(), "claude": engines["claude"].value()},
	}, nil
}
