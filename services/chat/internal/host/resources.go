package host

import "context"

type waitingTurn struct {
	Editable bool   `json:"editable"`
	ID       string `json:"id"`
	Seq      int    `json:"seq"`
	Agent    string `json:"agentId"`
	Text     string `json:"text"`
}

// The desktop-only archive is deliberately absent on team deployments.
func (t txProject) resource(ctx context.Context, kind, id, actor string) (object, error) {
	switch kind {
	case "records":
		return t.records(ctx, id)
	case "inbox":
		if id != "current" {
			return nil, missing
		}
		return t.inbox(ctx, actor)
	case "images":
		images, err := t.images(ctx, id)
		return object{"images": images}, err
	case "queue":
		if !uuid.MatchString(id) {
			return nil, invalid
		}
		if _, err := t.session(ctx, id); err != nil {
			return nil, err
		}
		items, err := collect[waitingTurn](ctx, t, `SELECT coalesce(m.actor=$3 AND m.total=1,false),t.id,t.seq,t.agent,t.prompt
          FROM chat_turns t LEFT JOIN chat_turn_meta m ON m.project=t.project AND m.turn=t.id
          LEFT JOIN chat_turn_order o ON o.project=t.project AND o.turn=t.id
          WHERE t.project=$1 AND t.session=$2 AND t.status='queued' ORDER BY coalesce(o.place,t.seq) LIMIT 20`, t.project, id, actor)
		return object{"items": items}, err
	default:
		return nil, missing
	}
}
