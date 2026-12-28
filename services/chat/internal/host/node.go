package host

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5"
)

// Filter by engine and binding only after finding each session's head.
const nextTurn = `
 SELECT q.id,q.session,q.agent,a.name,a.role,a.engine,q.prompt,coalesce(c.handle,''),coalesce(meta.effort,''),coalesce(meta.image_count,0)
 FROM chat_turns q JOIN chat_sessions s ON (s.project,s.id)=(q.project,q.session)
 JOIN chat_agents a ON (a.project,a.id)=(q.project,q.agent)
 LEFT JOIN chat_turn_meta meta ON meta.project=q.project AND meta.turn=q.id
 LEFT JOIN chat_turn_order moved ON moved.project=q.project AND moved.turn=q.id
 LEFT JOIN chat_contexts c ON (c.project,c.session,c.agent)=(q.project,q.session,q.agent)
 WHERE q.project=$1 AND q.status='queued' AND NOT s.archived AND NOT s.paused AND NOT s.active
 AND ($4 OR coalesce(meta.effort,'')='') AND ($5 OR coalesce(meta.image_count,0)=0)
 AND a.engine=ANY($2) AND (c.instance IS NULL OR c.instance=$3)
 AND NOT EXISTS (SELECT FROM chat_turns prior LEFT JOIN chat_turn_order pos ON pos.project=prior.project AND pos.turn=prior.id WHERE prior.project=q.project
  AND prior.session=q.session AND prior.status='queued' AND coalesce(pos.place,prior.seq)<coalesce(moved.place,q.seq))
 ORDER BY q.ticket LIMIT 1`

func (t txProject) poll(ctx context.Context, f fields) (any, error) {
	p, instance := t.project, f.str("instance")
	var engines []string
	var inputs []string
	if f["inputs"] != nil && (json.Unmarshal(f["inputs"], &inputs) != nil || !unique(inputs, 2, func(v string) bool { return v == "effort" || v == "jpeg" })) {
		return nil, invalid
	}
	if !f.allowed("instance", "engines", "inputs") || !instanceName.MatchString(instance) || json.Unmarshal(f["engines"], &engines) != nil || !unique(engines, 2, engine) {
		return nil, invalid
	}
	var other, busy bool
	err := t.QueryRow(ctx, `SELECT (instance<>$2 AND coalesce(seen_at>clock_timestamp()-interval '45 seconds',false)),
 EXISTS(SELECT FROM chat_turns WHERE project=$1 AND expires IS NOT NULL) FROM chat_projects WHERE project=$1`, p, instance).Scan(&other, &busy)
	if err != nil {
		return nil, err
	}
	if other {
		return nil, conflict
	}
	// A busy or legacy poll replaces the previous declaration too. Use the
	// database timestamp of this exact registration in the same round trip.
	acceptEffort, acceptJPEG := slices.Contains(inputs, "effort"), slices.Contains(inputs, "jpeg")
	tag, err := t.Exec(ctx, `WITH live AS (
 UPDATE chat_projects SET instance=$2,engines=$3,seen_at=clock_timestamp()
 WHERE project=$1 AND (instance=$2 OR NOT $4)
 RETURNING project,instance,seen_at)
 INSERT INTO chat_node_inputs(project,instance,seen_at,effort,jpeg)
 SELECT project,instance,seen_at,$5,$6 FROM live
 ON CONFLICT(project) DO UPDATE SET instance=excluded.instance,seen_at=excluded.seen_at,
 effort=excluded.effort,jpeg=excluded.jpeg`, p, instance, engines, busy, acceptEffort, acceptJPEG)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, conflict
	}
	if busy {
		return nil, nil
	}
	var imageCount int
	var id, sid, aid, name, role, engine, text, handle, effort string
	err = t.QueryRow(ctx, nextTurn, p, engines, instance, acceptEffort, acceptJPEG).Scan(&id, &sid, &aid, &name, &role, &engine, &text, &handle, &effort, &imageCount)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var b [32]byte
	rand.Read(b[:])
	lease := hex.EncodeToString(b[:])
	sum := sha256.Sum256([]byte(lease))
	if _, err = t.Exec(ctx, `UPDATE chat_turns SET status='running',lease=$3,instance=$4,expires=clock_timestamp()+interval '60 seconds',updated=$5 WHERE project=$1 AND id=$2`, p, id, sum[:], instance, t.now); err != nil {
		return nil, err
	}
	_, err = t.Exec(ctx, `UPDATE chat_sessions SET active=true,queued=queued-1,updated=$3 WHERE project=$1 AND id=$2`, p, sid, t.now)
	result := object{"id": id, "lease": lease, "sessionId": sid, "agentId": aid, "agentName": name, "role": role, "engine": engine, "text": text}
	if imageCount > 0 {
		data, e := t.images(ctx, id)
		if e != nil {
			return nil, e
		}
		result["images"] = data
	}
	if effort != "" {
		result["effort"] = effort
	}
	if handle != "" {
		result["context"] = handle
	}
	return result, err
}

func validSteps(raw []byte) bool {
	var steps []fields
	if json.Unmarshal(raw, &steps) != nil || len(steps) > 80 {
		return false
	}
	for _, step := range steps {
		kind := step.str("kind")
		if !step.allowed("kind", "text") || (kind != "plan" && kind != "tool" && kind != "notice") || !label(step.str("text"), 1024) {
			return false
		}
	}
	return true
}

func validUsage(raw []byte) bool {
	var v fields
	if json.Unmarshal(raw, &v) != nil || !v.allowed("input", "output") {
		return false
	}
	for _, k := range []string{"input", "output"} {
		var count int64
		if json.Unmarshal(v[k], &count) != nil || count < 0 || count > 9007199254740991 {
			return false
		}
	}
	return true
}

func validUpdate(f fields, finish bool) bool {
	if !uuid.MatchString(f.str("id")) || !leaseText.MatchString(f.str("lease")) {
		return false
	}
	if v := f["answer"]; v != nil && (v[0] != '"' || len(f.str("answer")) > 128<<10) {
		return false
	}
	if v := f["steps"]; v != nil && !validSteps(v) {
		return false
	}
	if f["context"] != nil {
		handle := f.str("context")
		if !label(handle, 1024) || strings.IndexFunc(handle, unicode.IsControl) >= 0 {
			return false
		}
	}
	if !finish {
		return f.allowed("id", "lease", "answer", "steps", "context", "request")
	}
	if !f.allowed("id", "lease", "status", "answer", "steps", "context", "usage", "error") || f["answer"] == nil || f["steps"] == nil {
		return false
	}
	if f["usage"] != nil && !validUsage(f["usage"]) {
		return false
	}
	if f["error"] != nil {
		switch f.str("error") {
		case "sdk_error", "context_error", "cancelled", "limit", "offline":
		default:
			return false
		}
	}
	switch f.str("status") {
	case "succeeded", "failed", "cancelled":
		return true
	}
	return false
}

func (t txProject) update(ctx context.Context, f fields, finish bool) (object, error) {
	if !validUpdate(f, finish) {
		return nil, invalid
	}
	p, id := t.project, f.str("id")
	sum := sha256.Sum256([]byte(f.str("lease")))
	var sid, agent, instance string
	var cancelled bool
	err := t.QueryRow(ctx, `SELECT q.session,q.agent,q.instance,q.status='cancelling' FROM chat_turns q
 JOIN chat_projects n ON n.project=q.project AND n.instance=q.instance
 WHERE q.project=$1 AND q.id=$2 AND q.lease=$3 AND q.expires>clock_timestamp()`, p, id, sum[:]).Scan(&sid, &agent, &instance, &cancelled)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, conflict
	}
	if err != nil {
		return nil, err
	}
	if handle := f.str("context"); handle != "" {
		tag, e := t.Exec(ctx, `INSERT INTO chat_contexts(project,session,agent,instance,handle) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT(project,session,agent) DO UPDATE SET handle=EXCLUDED.handle
    WHERE chat_contexts.instance=EXCLUDED.instance AND chat_contexts.handle=EXCLUDED.handle`, p, sid, agent, instance, handle)
		if e != nil {
			return nil, e
		}
		if tag.RowsAffected() != 1 {
			return nil, conflict
		}
	}
	status, reason := f.str("status"), f.str("error")
	switch {
	case finish && (cancelled || status == "cancelled"):
		status, reason = "cancelled", "cancelled"
	case status == "failed" && reason == "":
		reason = "sdk_error"
	case status == "succeeded":
		reason = ""
	}
	var answer *string
	if f["answer"] != nil {
		a := f.str("answer")
		answer = &a
	}
	tag, err := t.Exec(ctx, `UPDATE chat_turns SET answer=coalesce($3,answer),steps=coalesce($4::jsonb,steps),updated=$5,
   status=CASE WHEN $6 THEN $7 ELSE status END,
   lease=CASE WHEN $6 THEN NULL ELSE lease END,
   instance=CASE WHEN $6 THEN NULL ELSE instance END,
   expires=CASE WHEN $6 THEN NULL ELSE clock_timestamp()+interval '60 seconds' END,
   error=$8,usage=$9::jsonb WHERE project=$1 AND id=$2 AND expires>clock_timestamp()`,
		p, id, answer, f["steps"], t.now, finish, status, reason, f["usage"])
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, conflict
	}
	// The base table is the old statement snapshot. RETURNING provides the
	// renewed marker. Only carry forward options that matched the old marker.
	if _, err = t.Exec(ctx, `WITH live AS (
 UPDATE chat_projects SET seen_at=clock_timestamp() WHERE project=$1
 RETURNING project,instance,seen_at)
 UPDATE chat_node_inputs i SET seen_at=l.seen_at
 FROM live l JOIN chat_projects prior ON prior.project=l.project
 WHERE i.project=l.project AND i.instance=l.instance AND i.seen_at=prior.seen_at`, p); err != nil {
		return nil, err
	}
	_, err = t.Exec(ctx, `UPDATE chat_sessions SET updated=$3,active=NOT $4,paused=paused OR $5 WHERE project=$1 AND id=$2`, p, sid, t.now, finish, finish && status != "succeeded")
	if err != nil {
		return nil, err
	}
	if finish || cancelled || f["request"] == nil {
		if err = t.retire(ctx, id); err != nil {
			return nil, err
		}
		if finish {
			return object{"status": status}, nil
		}
		return object{"cancel": cancelled}, nil
	}
	result := object{"cancel": false}
	decision, err := t.observe(ctx, id, f["request"])
	if err != nil {
		return nil, err
	}
	if decision != nil {
		result["decision"] = decision
	}
	return result, nil
}
