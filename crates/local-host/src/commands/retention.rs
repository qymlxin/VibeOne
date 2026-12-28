//! Remove one reviewed archive inside the existing command transaction.
//! Receipts and project agents outlive the conversation.
use super::{require_idle, uuid, valid};
use crate::error::{Result, check, conflict_if};
use rusqlite::{Connection, params};

fn imported(db: &Connection, project: &str, id: &str) -> Result<bool> {
    let installed:bool=db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='vo_legacy_archives' COLLATE NOCASE)",
        [],|row|row.get(0))?;
    if !installed {
        return Ok(false);
    }
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM vo_legacy_archives WHERE project=?1 AND session=?2)",
        params![project, id],
        |row| row.get(0),
    )?)
}

// The model enforces project-scoped foreign keys. Also fail closed when an
// inconsistent tool request or image batch would span two conversations.
const PROTECTED: &str = "
 SELECT EXISTS (
   SELECT 1 FROM tool_requests r JOIN turns t ON t.project=r.project AND t.id=r.turn
   WHERE r.project=?1 AND (r.session=?2 OR t.session=?2)
   AND (r.session<>t.session OR r.state='pending' OR r.prompt IS NOT NULL OR r.response IS NOT NULL)
 ) OR EXISTS (
   SELECT 1 FROM turn_meta m JOIN turns t ON t.project=m.project AND t.id=m.turn
   JOIN turns root ON root.project=m.project AND root.id=m.batch
   WHERE m.project=?1 AND t.session<>root.session AND (t.session=?2 OR root.session=?2)
 )";

pub(super) fn delete(
    db: &Connection,
    project: &str,
    id: &str,
    title: &str,
    updated: i64,
    count: i32,
) -> Result<()> {
    check(
        uuid(id)
            && valid(title, 240)
            && (1..=9_007_199_254_740_991).contains(&updated)
            && count >= 0,
    )?;
    let (archived, stored, stamp, turns): (bool, String, i64, i64) = db.query_row(
        "SELECT archived,title,updated,count FROM sessions WHERE project=?1 AND id=?2",
        params![project, id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    conflict_if(!archived || stored != title || stamp != updated || turns != i64::from(count))?;
    conflict_if(imported(db, project, id)?)?;
    require_idle(db, project, id)?;
    conflict_if(db.query_row(PROTECTED, params![project, id], |r| r.get(0))?)?;

    // The per-turn foreign keys cascade to images, metadata, ordering and
    // retired decisions. A disagreeing child count rolls everything back.
    let removed=db.execute(
        "DELETE FROM turns WHERE project=?1 AND session=?2 AND status IN ('succeeded','failed','cancelled','interrupted')
          AND lease IS NULL AND expires IS NULL AND holder IS NULL",params![project,id])?;
    conflict_if(removed != count as usize)?;
    db.execute(
        "DELETE FROM members WHERE project=?1 AND session=?2",
        params![project, id],
    )?;
    conflict_if(db.execute(
        "DELETE FROM sessions WHERE project=?1 AND id=?2 AND archived=1 AND updated=?3 AND count=?4",
        params![project,id,updated,count])?!=1)
}
