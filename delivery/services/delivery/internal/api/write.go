package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/qymlxin/VibeOne/services/delivery/internal/commands"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
	"github.com/qymlxin/VibeOne/services/delivery/internal/integration"
)

var keyPattern = regexp.MustCompile(`^[a-zA-Z0-9._:-]{8,128}$`)

func (s *Server) command(w http.ResponseWriter, r *http.Request, scope domain.Scope) (any, error) {
	ctx := r.Context()
	id := r.Header.Get("Idempotency-Key")
	if !keyPattern.MatchString(id) {
		return nil, domain.Fail(400, "invalid_key", "请提供唯一的请求标识")
	}
	raw, err := body(w, r, 512<<10, true)
	if err != nil {
		return nil, err
	}
	var header struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(raw, &header) != nil || header.Type == "" {
		return nil, domain.Fail(400, "invalid_command", "请检查操作类型")
	}
	if strings.HasPrefix(header.Type, "plugin.") && !scope.Member.Allowed("admin") {
		return nil, domain.Fail(403, "forbidden", "需要项目管理员权限")
	}
	hash := sha256.Sum256(raw)
	var result domain.Result
	err = pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `INSERT INTO vo_requests(project,member,key,payload) VALUES ($1,$2,$3,$4)
   ON CONFLICT DO NOTHING`, scope.Project, scope.Member.ID, id, hash[:])
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			// ON CONFLICT waits for the current owner. The next READ COMMITTED
			// statement sees the original committed result, even on a different node.
			var prior, response []byte
			if err = tx.QueryRow(ctx, `SELECT payload,result FROM vo_requests WHERE project=$1 AND member=$2 AND key=$3`, scope.Project, scope.Member.ID, id).Scan(&prior, &response); err != nil {
				return err
			}
			if !bytes.Equal(prior, hash[:]) {
				return domain.Fail(409, "key_conflict", "相同请求标识已用于其他内容")
			}
			return json.Unmarshal(response, &result)
		}
		action := commands.Apply
		if strings.HasPrefix(header.Type, "plugin.") {
			action = applyPlugin
		} else if header.Type == "run.queue" || header.Type == "run.cancel" {
			action = s.applyReview
		}
		result, err = action(ctx, tx, scope, raw)
		if err != nil {
			return err
		}
		if err = s.record(ctx, tx, scope.Project, scope.Member, result); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE vo_requests SET result=$4 WHERE project=$1 AND member=$2 AND key=$3`, scope.Project, scope.Member.ID, id, result)
		return err
	})
	return result, err
}

func (s *Server) record(ctx context.Context, tx pgx.Tx, project string, actor domain.Member, result domain.Result) error {
	var seq int64
	var at time.Time
	if err := tx.QueryRow(ctx, `INSERT INTO vo_audit(project,actor,name,type,subject,requirement,note)
 VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING seq,at`, project, actor.ID, actor.Name, result.Type, result.ID, result.Requirement, result.Note).Scan(&seq, &at); err != nil {
		return err
	}
	subscriptions := s.Policy.Targets[project]
	if len(subscriptions) == 0 {
		return nil
	}
	date := at.UTC().Format(time.RFC3339Nano)
	event, err := json.Marshal(object{"specversion": "1.0", "time": date, "type": "io.vibeone." + result.Type,
		"id": project + "-" + strconv.FormatInt(seq, 10), "source": "/vibeone/projects/" + project, "subject": result.ID,
		"data": object{"seq": seq, "at": date, "project": project, "actor": object{"id": actor.ID, "name": actor.Name}, "type": result.Type,
			"subject": result.ID, "requirement": result.Requirement, "note": result.Note}})
	if err != nil {
		return err
	}
	for _, t := range subscriptions {
		if err := integration.Enqueue(ctx, tx, project, event, t); err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) hook(w http.ResponseWriter, r *http.Request) (any, error) {
	ctx := r.Context()
	p := s.Policy.Projects[r.PathValue("project")]
	channel := r.PathValue("channel")
	invalid := domain.Fail(401, "invalid_credential", "接入凭据无效")
	if p == nil {
		return nil, invalid
	}
	switch channel {
	case "intake":
		digest := sha256.Sum256([]byte(bearer(r)))
		if subtle.ConstantTimeCompare(p.Intake[:], digest[:]) != 1 {
			return nil, invalid
		}
	case "github":
		if p.GitHubSecret == "" || len(r.Header.Values("X-Hub-Signature-256")) != 1 || len(r.Header.Values("X-GitHub-Event")) != 1 {
			return nil, invalid
		}
	default:
		return nil, domain.Fail(404, "not_found", "未找到接入通道")
	}
	raw, err := body(w, r, 512<<10, false)
	if err != nil {
		return nil, err
	}
	var response object
	err = pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var result domain.Result
		var duplicate bool
		var err error
		actor := domain.Member{ID: "channel-cloudevents", Name: "CloudEvents"}
		if channel == "github" {
			actor = domain.Member{ID: "channel-github", Name: "GitHub"}
			result, duplicate, err = integration.GitHub(ctx, tx, p.ID, raw, r.Header.Get("X-Hub-Signature-256"), r.Header.Get("X-GitHub-Event"), p.GitHubSecret, p.Repository)
		} else {
			result, duplicate, err = integration.Intake(ctx, tx, p.ID, raw)
		}
		if err != nil {
			return err
		}
		if result.ID == "" {
			response = object{"ignored": true}
			return nil
		}
		response = object{"id": result.ID, "duplicate": duplicate}
		if duplicate {
			return nil
		}
		return s.record(ctx, tx, p.ID, actor, result)
	})
	return response, err
}
