package host

import (
	"context"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
)

const activityPage = 24

// Count the authorized index once. Fetch titles only for the requested rows.
// C collation matches SQLite's binary ordering for project and session IDs.
const projectActivity = `
WITH ranked AS MATERIALIZED (
 SELECT project,id,updated,active,paused,queued,
  CASE WHEN active THEN 1 WHEN paused OR queued>0 THEN 2 ELSE 3 END AS state
 FROM chat_sessions WHERE project=ANY($1::text[]) AND NOT archived
), totals AS (
 SELECT count(*) FILTER(WHERE state=1),count(*) FILTER(WHERE state=2),count(*) FILTER(WHERE state=3)
 FROM ranked
), page AS (
 SELECT * FROM ranked WHERE $2::int=0 OR state=$2
 ORDER BY state,updated DESC,project COLLATE "C",id COLLATE "C" LIMIT $3 OFFSET $4
)
SELECT totals.*,coalesce(p.project,''),coalesce(p.id,''),coalesce(s.title,''),
 coalesce(p.updated,0),coalesce(p.active,false),coalesce(p.paused,false),coalesce(p.queued,0)
FROM totals LEFT JOIN page p ON true LEFT JOIN chat_sessions s ON s.project=p.project AND s.id=p.id
ORDER BY p.state,p.updated DESC,p.project COLLATE "C",p.id COLLATE "C"`

func (s *Server) activity(ctx context.Context, r *http.Request, viewer user, filter, token string) (object, error) {
	if r.ContentLength != 0 || len(r.TransferEncoding) > 0 || r.URL.RawQuery != "" || r.URL.ForceQuery || len(r.Header.Values("Idempotency-Key")) != 0 {
		return nil, invalid
	}
	page, err := strconv.Atoi(token)
	if err != nil || page < 0 || page > 999999 || strconv.Itoa(page) != token {
		return nil, invalid
	}
	state, ok := map[string]int{"all": 0, "active": 1, "waiting": 2, "recent": 3}[filter]
	if !ok {
		return nil, invalid
	}
	visible := make([]string, 0, len(s.policy.Projects))
	for _, p := range s.policy.Projects {
		if s.policy.roles[p.ID][viewer.ID] != "" {
			visible = append(visible, p.ID)
		}
	}
	return s.historySnapshot(ctx, func(ctx context.Context, tx pgx.Tx) (object, error) {
		rows, err := tx.Query(ctx, projectActivity, visible, state, activityPage, page*activityPage)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		items := make([]object, 0, activityPage)
		var active, waiting, recent int64
		for rows.Next() {
			var project, id, title string
			var updated int64
			var live, paused bool
			var queued int
			if err = rows.Scan(&active, &waiting, &recent, &project, &id, &title, &updated, &live, &paused, &queued); err != nil {
				return nil, err
			}
			if project != "" {
				items = append(items, object{"project": project, "id": id, "title": title, "updatedAt": updated, "active": live, "paused": paused, "queued": queued})
			}
		}
		return object{"counts": object{"active": active, "waiting": waiting, "recent": recent}, "items": items}, rows.Err()
	})
}
