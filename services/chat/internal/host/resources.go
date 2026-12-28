package host

import "context"

type waitingTurn struct {
	ID    string `json:"id"`
	Seq   int    `json:"seq"`
	Agent string `json:"agentId"`
	Text  string `json:"text"`
}

// The desktop-only archive is deliberately absent on team deployments.
func (t txProject) resource(ctx context.Context, kind, id, actor string) (object, error) {
	switch kind {
	case "queue":
		if !uuid.MatchString(id) {
			return nil, invalid
		}
		if _, err := t.session(ctx, id); err != nil {
			return nil, err
		}
		items, err := collect[waitingTurn](ctx, t, `SELECT id,seq,agent,prompt FROM chat_turns
          WHERE project=$1 AND session=$2 AND status='queued' ORDER BY seq LIMIT 20`, t.project, id)
		return object{"items": items}, err
	default:
		return nil, missing
	}
}
