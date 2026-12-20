package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

// All predicates below are constants. Client values bind only to parameters.
const eligible = ` ((stage IN ('review','codeReview','acceptance') AND NOT (excluded ? $2)) OR
 (stage IN ('release','observation') AND release_state IN ('requested','rollbackRequested') AND proposer IS DISTINCT FROM $2))`

func (s *Server) workspace(_ http.ResponseWriter, r *http.Request, scope domain.Scope) (any, error) {
	var pending, reviews int
	var latest int64
	err := s.DB.QueryRow(r.Context(), `SELECT
  (SELECT count(*) FROM vo_intake WHERE project=$1 AND body->>'state'='pending'),
  CASE WHEN $3 THEN (SELECT count(*) FROM vo_requirements WHERE project=$1 AND `+eligible+`) ELSE 0 END,
  COALESCE((SELECT seq FROM vo_audit WHERE project=$1 ORDER BY seq DESC LIMIT 1),0)`,
		scope.Project, scope.Member.ID, scope.Member.Allowed("reviewer")).Scan(&pending, &reviews, &latest)
	if err != nil {
		return nil, err
	}
	p := s.Policy.Projects[scope.Project]
	return object{
		"project": object{"id": p.ID, "name": p.Name}, "member": scope.Member, "members": p.Members, "separateReviews": true, "requirePrototype": false,
		"environments": []object{{"id": "manual", "name": "手工验证", "production": false, "delivery": "manual", "checks": []string{}}},
		"counts":       object{"pending": pending, "reviews": reviews, "notifications": 0, "incidents": 0, "runs": 0}, "latest": latest,
		"favorites": []string{}, "integrations": []object{}, "resources": []object{}, "available": []string{}, "notificationRevision": strconv.FormatInt(latest, 10),
	}, nil
}

const auditFields = `jsonb_strip_nulls(jsonb_build_object('project',project,'seq',seq,'actor',jsonb_build_object('id',actor,'name',name),'subject',subject,'type',type,'note',note,'requirement',nullif(requirement,''),'at',at))`
const headFields = `jsonb_strip_nulls(jsonb_build_object('id',id,'title',title,'stage',stage,'owner',owner,'priority',priority,'updatedAt',updated,'version',revision,'due',due,
 'release',CASE WHEN release_state IS NOT NULL THEN jsonb_build_object('state',release_state,
   'environment',body#>>'{releases,-1,environment}','artifact',body#>>'{releases,-1,artifact}') END))`

// Project the selected page only. Role eligibility follows taskPermissions in
// contracts/model.ts. Open work counts include blocked tasks but ready work does not.
const assignment = ` || (SELECT jsonb_strip_nulls(jsonb_build_object('assignment',jsonb_build_object(
 'owner',owner=$2,'open',count(*),'doing',nullif(count(*) FILTER (WHERE task->>'status'='doing'),0),
 'ready',count(*) FILTER (WHERE stage='development' AND task->>'status'<>'doing'
   AND ($3 OR ($4 AND task->>'role'='qa') OR ($5 AND task->>'role'='sre'))
   AND jsonb_path_query_array(body,'$.tasks[*] ? (@.status == "done").id') @> coalesce(task->'dependencies','[]'::jsonb)))))
 FROM jsonb_array_elements(body->'tasks') task WHERE task->>'owner'=$2 AND task->>'status'<>'done')`

const backlogFields = `jsonb_strip_nulls(jsonb_build_object('id',id,'title',title,'stage',stage,
 'owner',owner,'ownerName',coalesce($2::jsonb->>owner,owner),'priority',priority,'version',revision,'due',due))`

func invalidQuery() error { return domain.Fail(400, "invalid_query", "请核对查询参数") }
func intOption(q url.Values, name string, d, min, max int) (int, error) {
	if !q.Has(name) {
		return d, nil
	}
	n, err := strconv.Atoi(q.Get(name))
	if err != nil || n < min || n > max {
		return 0, invalidQuery()
	}
	return n, nil
}

func (s *Server) queue(_ http.ResponseWriter, r *http.Request, scope domain.Scope) (any, error) {
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return nil, invalidQuery()
	}
	for k, v := range q {
		switch k {
		case "scope", "kind", "q", "limit", "offset":
		default:
			return nil, invalidQuery()
		}
		if len(v) != 1 || !utf8.ValidString(v[0]) || strings.ContainsRune(v[0], 0) {
			return nil, invalidQuery()
		}
	}
	kind, filter, term := q.Get("kind"), q.Get("scope"), strings.TrimSpace(q.Get("q"))
	limit := 40
	backlog := strings.HasSuffix(r.URL.Path, "/iterations/backlog")
	if backlog {
		if kind != "" || filter != "" {
			return nil, invalidQuery()
		}
		kind, filter, limit = "requirement", "active", 20
	}
	if utf8.RuneCountInString(term) > 180 {
		return nil, invalidQuery()
	}
	limit, err = intOption(q, "limit", limit, 1, 100)
	if err != nil {
		return nil, err
	}
	offset, err := intOption(q, "offset", 0, 0, 1000000)
	if err != nil {
		return nil, err
	}
	args := []any{scope.Project}
	bind := func(v any) string { args = append(args, v); return "$" + strconv.Itoa(len(args)) }
	table, fields, sort, search := "vo_requirements", headFields, "updated DESC,ordinal DESC", "searchable"
	where := "project=$1"
	switch kind {
	case "requirement":
		switch filter {
		case "", "all":
		case "active":
			where += " AND stage<>'done'"
			if backlog {
				names := make(map[string]string, len(scope.Members))
				for _, m := range scope.Members {
					names[m.ID] = m.Name
				}
				bind(names)
				fields = backlogFields
				sort = "priority,due NULLS LAST," + sort
			}
		case "mine":
			where += " AND stage<>'done' AND (owner=" + bind(scope.Member.ID) + " OR open_people ? $2)"
			sort = "priority,due NULLS LAST," + sort
			bind(scope.Member.Allowed("developer"))
			bind(scope.Member.Allowed("reviewer"))
			bind(scope.Member.Allowed("operator"))
			fields += assignment
		case "reviews":
			if scope.Member.Allowed("reviewer") {
				bind(scope.Member.ID)
				where += " AND " + eligible
			} else {
				where += " AND false"
			}
		case "releases":
			where += " AND released"
		default:
			return nil, invalidQuery()
		}
	case "intake":
		table, fields, sort, search = "vo_intake", "body", "body->>'updatedAt' DESC,id", "lower((body->>'text')||' '||(body->>'author'))"
		switch filter {
		case "", "all":
		case "pending", "linked", "dismissed":
			where += " AND body->>'state'=" + bind(filter)
		default:
			return nil, invalidQuery()
		}
	case "audit":
		if filter != "" && filter != "all" {
			return nil, invalidQuery()
		}
		table, fields, sort, search = "vo_audit", auditFields, "seq DESC", "lower(subject||' '||type||' '||note||' '||name)"
	default:
		return nil, invalidQuery()
	}
	if term != "" {
		where += " AND strpos(" + search + ",lower(" + bind(term) + "))>0"
	}
	// A single snapshot keeps the count and page consistent even for empty offsets.
	from := " FROM " + table + " WHERE " + where
	statement := "SELECT (SELECT count(*)" + from + "), COALESCE((SELECT json_agg(entry) FROM (SELECT " + fields + " AS entry" + from + " ORDER BY " + sort + " LIMIT " + bind(limit) + " OFFSET " + bind(offset) + ") page),'[]'::json)"
	var total int
	var rows json.RawMessage
	err = s.DB.QueryRow(r.Context(), statement, args...).Scan(&total, &rows)
	return object{"items": rows, "total": total, "offset": offset}, err
}
func (s *Server) detail(_ http.ResponseWriter, r *http.Request, scope domain.Scope) (any, error) {
	var item, comments, sources, events json.RawMessage
	err := s.DB.QueryRow(r.Context(), `SELECT body,
 (SELECT coalesce(json_agg(x.body),'[]') FROM (SELECT body FROM vo_comments WHERE project=$1 AND requirement=$2 ORDER BY body->>'createdAt' DESC,id LIMIT 100) x),
 (SELECT coalesce(json_agg(x.body),'[]') FROM (SELECT body FROM vo_intake WHERE project=$1 AND body->>'requirement'=$2 ORDER BY body->>'updatedAt' DESC,id LIMIT 100) x),
 (SELECT coalesce(json_agg(x.event),'[]') FROM (SELECT `+auditFields+` AS event FROM vo_audit WHERE project=$1 AND requirement=$2 ORDER BY seq DESC LIMIT 100) x)
 FROM vo_requirements WHERE project=$1 AND id=$2`, scope.Project, r.PathValue("id")).Scan(&item, &comments, &sources, &events)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.Fail(404, "not_found", "未找到需求")
	}
	return object{"item": item, "comments": comments, "sources": sources, "events": events}, err
}
