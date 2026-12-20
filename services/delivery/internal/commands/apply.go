package commands

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
	"github.com/qymlxin/VibeOne/services/delivery/internal/reviewassist"
)

// Apply runs in the API's transaction. The caller must roll back on any error,
// including partial matches on a batch of inbox IDs.
func Apply(ctx context.Context, tx pgx.Tx, scope domain.Scope, raw []byte) (domain.Result, error) {
	var result domain.Result
	c, err := decode(raw)
	if err != nil {
		return result, err
	}
	if !scope.Member.Allowed("product", "developer", "reviewer", "operator") {
		return result, denied("只读成员不能修改项目")
	}
	if !scope.Member.Allowed("product") {
		switch c.Type {
		case "intake.link", "intake.dismiss", "intake.restore", "requirement.create", "requirement.update", "requirement.confirm":
			return result, denied("需要产品权限")
		}
	}
	project := scope.Project
	result.Type = c.Type
	now := timestamp()
	switch c.Type {
	case "intake.add":
		if !clean(&c.Text, 12000, false) || c.Author != "" && !clean(&c.Author, 180, true) || c.Origin != "" && !clean(&c.Origin, 180, true) {
			return result, invalid("请核对收件正文和来源")
		}
		if c.Author == "" {
			c.Author = scope.Member.Name
		}
		if c.Origin == "" {
			c.Origin = "手动录入"
		}
		result.ID = rand.Text()
		result.Note = "手动录入一条收件"
		body := map[string]any{"id": result.ID, "version": 1, "createdAt": now, "updatedAt": now,
			"source": "manual", "externalId": result.ID, "author": c.Author, "origin": c.Origin, "text": c.Text, "state": "pending"}
		_, err = tx.Exec(ctx, `INSERT INTO vo_intake(project,id,body) VALUES ($1,$2,$3)`, project, result.ID, body)
		return result, err

	case "intake.dismiss", "intake.restore":
		result.ID = c.Items[0]
		result.Note = "变更收件分拣状态"
		return result, triage(ctx, tx, project, c, "", now)

	case "comment.add":
		if !clean(&c.Text, 2400, false) {
			return result, invalid("请填写评论内容")
		}
		result.ID, result.Requirement = rand.Text(), c.ID
		result.Note = "添加评论"
		body := map[string]any{"id": result.ID, "version": 1, "createdAt": now, "updatedAt": now,
			"actor": who(scope.Member), "requirement": c.ID, "text": c.Text}
		tag, err := tx.Exec(ctx, `INSERT INTO vo_comments(project,id,requirement,body)
			SELECT project,$2,id,$4::jsonb FROM vo_requirements
			WHERE project=$1 AND id=$3 AND body->>'status' IS DISTINCT FROM 'withdrawn'`, project, result.ID, c.ID, body)
		if err == nil && tag.RowsAffected() != 1 {
			return result, missing()
		}
		return result, err

	case "requirement.create":
		def, err := c.definition(scope)
		if err != nil {
			return result, err
		}
		id, err := domain.NextID(ctx, tx, project)
		if err != nil {
			return result, err
		}
		item := requirement{
			record:     record{ID: id, Version: 1, CreatedAt: now, UpdatedAt: now},
			definition: def, CreatedBy: who(scope.Member), Stage: "definition",
			Designs: []design{}, Tasks: []task{}, Decisions: []decision{}, Releases: []release{},
		}
		if _, err = tx.Exec(ctx, `INSERT INTO vo_requirements(project,id,body) VALUES ($1,$2,$3)`, project, id, item); err != nil {
			return result, err
		}
		result.ID, result.Requirement, result.Version = id, id, 1
		result.Note = "创建需求"
		if len(c.Items) > 0 {
			err = triage(ctx, tx, project, c, id, now)
		}
		return result, err
	}

	var stored []byte
	err = tx.QueryRow(ctx, `SELECT body FROM vo_requirements WHERE project=$1 AND id=$2 FOR UPDATE`, project, c.ID).Scan(&stored)
	if errors.Is(err, pgx.ErrNoRows) {
		return result, missing()
	}
	if err != nil {
		return result, err
	}
	if err := reviewassist.Guard(ctx, tx, project, c.ID); err != nil {
		return result, err
	}
	// Never lose fields or silently ignore gates belonging to another profile.
	var item requirement
	decoder := json.NewDecoder(bytes.NewReader(stored))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&item) != nil || item.ID != c.ID || item.Version < 1 || item.Designs == nil || item.Tasks == nil || item.Decisions == nil || item.Releases == nil {
		return result, domain.Fail(409, "incompatible_record", "当前服务无法处理此需求的完整数据")
	}
	if c.Version != item.Version {
		return result, domain.Fail(409, "version_conflict", "需求已更新，请刷新后重试")
	}
	now = timestamp()
	if c.Type == "intake.link" {
		if item.Stage == "done" {
			return result, conflict("已交付需求不能新增来源")
		}
		err = triage(ctx, tx, project, c, item.ID, now)
	} else {
		err = item.transition(c, scope, now)
	}
	if err != nil {
		return result, err
	}
	item.Version++
	item.UpdatedAt = now
	body, err := json.Marshal(item)
	if err != nil {
		return result, err
	}
	// Bound transaction and read costs even across many revisions.
	if len(body) > 4<<20 {
		return result, conflict("需求历史过大，请联系管理员归档")
	}
	_, err = tx.Exec(ctx, `UPDATE vo_requirements SET body=$3 WHERE project=$1 AND id=$2`, project, item.ID, body)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "vo_manual_holder" {
		return result, domain.Fail(409, "environment_busy", "另一项需求正在使用该验证环境")
	}
	result.ID, result.Requirement, result.Version = item.ID, item.ID, item.Version
	result.Note = "需求阶段 · " + item.Stage
	return result, err
}

func timestamp() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

// Lock in the same order on every replica. Updating from the locked rows keeps
// webhook provenance intact, including fields unrelated to triage.
func triage(ctx context.Context, tx pgx.Tx, project string, c command, requirement, now string) error {
	expected, state := "pending", "linked"
	next := map[string]any{"updatedAt": now}
	switch c.Type {
	case "intake.dismiss":
		state = "dismissed"
		next["reason"] = c.Reason
	case "intake.restore":
		expected, state = "dismissed", "pending"
	default:
		next["requirement"] = requirement
	}
	next["state"] = state
	tag, err := tx.Exec(ctx, `
		WITH picked AS (
			SELECT id,body FROM vo_intake
			WHERE project=$1 AND id=ANY($2::text[]) AND body->>'state'=$3
			ORDER BY id FOR UPDATE
		)
		UPDATE vo_intake AS target
		SET body=(picked.body - 'reason') || $4::jsonb ||
		     jsonb_build_object('version',(picked.body->>'version')::int+1)
		FROM picked WHERE target.project=$1 AND target.id=picked.id`, project, c.Items, expected, next)
	if err == nil && tag.RowsAffected() != int64(len(c.Items)) {
		return conflict("部分收件已处理或不存在，请刷新后重选")
	}
	return err
}
