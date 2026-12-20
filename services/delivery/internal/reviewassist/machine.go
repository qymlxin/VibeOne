package reviewassist

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

type object = map[string]any

// Machine handles only authenticated machine operations. Apply all returned
// audit events before committing and send the reply only after commit.
func Machine(ctx context.Context, tx pgx.Tx, p Policy, operation string, raw []byte) (any, []domain.Result, error) {
	if !p.valid() {
		return nil, nil, disabled
	}
	if operation == "check" {
		if len(raw) != 0 {
			return nil, nil, invalid
		}
		return object{"format": "io.vibeone.worker-access.v1", "project": p.Project, "origin": p.Origin, "engines": p.Engines, "readOnly": true}, nil, nil
	}
	if domain.ValidateJSON(raw) != nil {
		return nil, nil, invalid
	}
	switch operation {
	case "poll":
		request, err := parsePoll(raw, p)
		if err != nil {
			return nil, nil, err
		}
		return claim(ctx, tx, p, request)
	case "heartbeat", "finish":
		body, err := parseReceipt(raw, operation == "finish")
		if err != nil {
			return nil, nil, err
		}
		return accept(ctx, tx, p, body)
	default:
		return nil, nil, invalid
	}
}

type run struct {
	id, requirement, requester, engine, status string
	revision                                   int
}

func claim(ctx context.Context, tx pgx.Tx, p Policy, v poll) (any, []domain.Result, error) {
	h, err := lock(ctx, tx, p.Project, true)
	if err != nil {
		return nil, nil, err
	}
	events, err := expire(ctx, tx, p.Project, h.now)
	if err != nil {
		return nil, nil, err
	}
	var leased bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM vo_review_runs
 WHERE project=$1 AND status IN ('running','cancelling'))`, p.Project).Scan(&leased); err != nil {
		return nil, nil, err
	}
	if (h.online || leased) && v.instance != h.instance {
		return nil, nil, domain.Fail(409, "worker_busy", "项目已绑定其他在线执行器")
	}
	_, err = tx.Exec(ctx, `UPDATE vo_review_hosts SET instance=$2,engines=$3,seen_at=$4 WHERE project=$1`, p.Project, v.instance, v.engines, h.now)
	if err != nil {
		return nil, nil, err
	}
	if leased {
		return nil, events, nil
	}

	var r run
	var instruction string
	// The host row is the project mutex. Never lock the requirement here. Human
	// writes already check this row through Guard while holding the requirement.
	err = tx.QueryRow(ctx, `SELECT id::text,requirement,revision,requester,engine,instruction
 FROM vo_review_runs WHERE project=$1 AND status='queued'
 AND (engine=ANY($2) OR NOT (engine=ANY($3))) ORDER BY ordinal LIMIT 1 FOR UPDATE`, p.Project, v.engines, p.Engines).
		Scan(&r.id, &r.requirement, &r.revision, &r.requester, &r.engine, &instruction)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, events, nil
	}
	if err != nil {
		return nil, nil, err
	}
	started, _, err := capacity(ctx, tx, p, h.now)
	if err != nil {
		return nil, nil, err
	}
	req, err := load(ctx, tx, p.Project, r.requirement, false)
	if err != nil {
		return nil, nil, err
	}
	prompt, promptErr := req.prompt(instruction)
	reason := ""
	if !p.eligible(r.requester) || req.Version != r.revision || !req.reviewable() || !p.accepts(req.ID) || promptErr != nil {
		reason = "assignment_changed"
	} else if !slices.Contains(p.Engines, r.engine) || started >= p.DailyLimit {
		reason = "policy_changed"
	}
	if reason != "" {
		_, err = tx.Exec(ctx, `UPDATE vo_review_runs SET status='interrupted',error=$3,finished_at=$4,expires_at=NULL,instruction=''
   WHERE project=$1 AND id=$2`, p.Project, r.id, reason, h.now)
		if err != nil {
			return nil, nil, err
		}
		return nil, append(events, event(r.id, r.requirement, "interrupted", r.engine)), nil
	}
	var bytes [32]byte
	rand.Read(bytes[:])
	lease := base64.RawURLEncoding.EncodeToString(bytes[:])
	digest := sha256.Sum256([]byte(lease))
	_, err = tx.Exec(ctx, `UPDATE vo_review_runs SET status='running',started_at=$3,expires_at=$4,lease=$5,instruction=''
 WHERE project=$1 AND id=$2`, p.Project, r.id, h.now, h.now.Add(45*time.Second), digest[:])
	if err != nil {
		return nil, nil, err
	}
	return object{"id": r.id, "project": p.Project, "requirement": r.requirement, "engine": r.engine,
		"role": "reviewer", "prompt": prompt, "lease": lease}, append(events, event(r.id, r.requirement, "started", r.engine)), nil
}

func accept(ctx context.Context, tx pgx.Tx, p Policy, v receipt) (any, []domain.Result, error) {
	h, err := lock(ctx, tx, p.Project, false)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, lost
	}
	if err != nil {
		return nil, nil, err
	}
	r := run{id: v.id}
	var steps []step
	var lease []byte
	var start time.Time
	err = tx.QueryRow(ctx, `SELECT requirement,requester,engine,status,steps,lease,started_at FROM vo_review_runs
 WHERE project=$1 AND id=$2 AND status IN ('running','cancelling') AND expires_at>$3
 AND started_at>$3::timestamptz-interval '1 hour' FOR UPDATE`, p.Project, v.id, h.now).
		Scan(&r.requirement, &r.requester, &r.engine, &r.status, &steps, &lease, &start)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, lost
	}
	if err != nil {
		return nil, nil, err
	}
	hash := sha256.Sum256([]byte(v.lease))
	if subtle.ConstantTimeCompare(lease, hash[:]) != 1 {
		return nil, nil, lost
	}
	for _, s := range v.steps {
		s.At = h.now.UTC()
		steps = append(steps, s)
	}
	if len(steps) > 100 {
		steps = steps[len(steps)-100:]
	}
	if _, err = tx.Exec(ctx, `UPDATE vo_review_hosts SET seen_at=$2 WHERE project=$1`, p.Project, h.now); err != nil {
		return nil, nil, err
	}
	// Revocation or an unexpected edit event must stop a read-only assignment.
	if !p.eligible(r.requester) || !slices.Contains(p.Engines, r.engine) || slices.ContainsFunc(v.steps, func(s step) bool { return s.Tag == "edit" }) {
		r.status = "cancelling"
	}
	if v.status == "" {
		expires := h.now.Add(45 * time.Second)
		if limit := start.Add(time.Hour); limit.Before(expires) {
			expires = limit
		}
		_, err = tx.Exec(ctx, `UPDATE vo_review_runs SET steps=$3,expires_at=$4,status=$5 WHERE project=$1 AND id=$2`, p.Project, v.id, steps, expires, r.status)
		if err != nil {
			return nil, nil, err
		}
		return object{"cancel": r.status == "cancelling"}, nil, nil
	}
	if r.status == "cancelling" {
		v.status, v.failure, v.summary = "cancelled", "", ""
	} else if v.failure == "interrupted" {
		v.status = "interrupted"
	}
	_, err = tx.Exec(ctx, `UPDATE vo_review_runs SET status=$3,error=$4,summary=$5,steps=$6,
 finished_at=$7,expires_at=NULL,lease=NULL WHERE project=$1 AND id=$2`, p.Project, v.id, v.status, v.failure, v.summary, steps, h.now)
	if err != nil {
		return nil, nil, err
	}
	return object{"status": v.status}, []domain.Result{event(v.id, r.requirement, v.status, r.engine)}, nil
}
