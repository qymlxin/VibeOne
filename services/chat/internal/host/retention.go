package host

import (
	"context"
	"strconv"
)

// Only a terminal, internally consistent archive is removable. Check both
// actual children and counters. Never cancel a lease or a pending tool on
// behalf of the administrator during deletion.
const protectedArchive = `
 SELECT EXISTS (
   SELECT 1 FROM chat_turns WHERE project=$1 AND session=$2
   AND (status IN ('queued','running','cancelling') OR lease IS NOT NULL)
 ) OR EXISTS (
   SELECT 1 FROM chat_tool_requests r JOIN chat_turns t ON (t.project,t.id)=(r.project,r.turn)
   WHERE r.project=$1 AND (r.session=$2 OR t.session=$2)
   AND (r.session<>t.session OR r.state='pending' OR r.prompt IS NOT NULL OR r.response IS NOT NULL)
 ) OR EXISTS (
   SELECT 1 FROM chat_turn_meta m JOIN chat_turns t ON (t.project,t.id)=(m.project,m.turn)
   JOIN chat_turns root ON (root.project,root.id)=(m.project,m.batch)
   WHERE m.project=$1 AND t.session<>root.session AND (t.session=$2 OR root.session=$2)
 )`

func (t txProject) deleteArchive(ctx context.Context, id string, f fields) error {
	title := f.str("title")
	count, eCount := strconv.ParseUint(string(f["turnCount"]), 10, 31)
	stamp, eStamp := strconv.ParseUint(string(f["updatedAt"]), 10, 53)
	if !f.allowed("type", "id", "title", "turnCount", "updatedAt") || !uuid.MatchString(id) ||
		!label(title, 240) || eCount != nil || eStamp != nil || stamp == 0 {
		return invalid
	}
	s, err := t.session(ctx, id)
	if err != nil {
		return err
	}
	if !s.Archived || s.Active || s.Queued != 0 || s.Title != title || s.UpdatedAt != int64(stamp) || s.TurnCount != int(count) {
		return conflict
	}
	var blocked bool
	if err = t.QueryRow(ctx, protectedArchive, t.project, id).Scan(&blocked); err != nil {
		return err
	}
	if blocked {
		return conflict
	}

	// Child keys cascade only from the removed turns to their metadata,
	// attachments, ordering and retired tool requests. Restrictive foreign keys
	// abort the existing transaction, including this operation's receipt.
	tag, err := t.Exec(ctx, `DELETE FROM chat_turns WHERE project=$1 AND session=$2 AND status IN ('succeeded','failed','cancelled','interrupted')
 AND lease IS NULL AND expires IS NULL AND instance IS NULL`, t.project, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != int64(count) {
		return conflict
	}
	if _, err = t.Exec(ctx, "DELETE FROM chat_contexts WHERE project=$1 AND session=$2", t.project, id); err != nil {
		return err
	}
	tag, err = t.Exec(ctx, `DELETE FROM chat_sessions WHERE project=$1 AND id=$2 AND archived AND updated=$3 AND turns=$4`, t.project, id, s.UpdatedAt, s.TurnCount)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return conflict
	}
	// Operator-owned deferred references must fail inside the same command
	// error mapping as immediate references, before recording success.
	_, err = t.Exec(ctx, "SET CONSTRAINTS ALL IMMEDIATE")
	return err
}
