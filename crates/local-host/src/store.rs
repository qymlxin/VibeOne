use crate::{
    config::Policy,
    error::{Error, Result, check},
};
use rusqlite::{Connection, OpenFlags, OptionalExtension, Row, TransactionBehavior, params};
use serde_json::{Value, json};
use std::{
    fs::{self, OpenOptions},
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

pub fn clock() -> Result<i64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::Unavailable)?
        .as_millis() as i64)
}

pub fn open(path: &Path, policy: &Policy) -> Result<Connection> {
    check(path.file_name().is_some() && path != Path::new(":memory:"))?;
    // Canonicalize only the parent. /var and /tmp are symlinks on macOS.
    // The database file itself is always opened with NOFOLLOW.
    let parent = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let resolved = parent
        .canonicalize()
        .map_err(|_| Error::Unavailable)?
        .join(path.file_name().ok_or(Error::Invalid)?);
    let path = resolved.as_path();
    let mut file = OpenOptions::new();
    file.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        file.mode(0o600);
    }
    if let Err(e) = file.open(path)
        && e.kind() != std::io::ErrorKind::AlreadyExists
    {
        return Err(Error::Unavailable);
    }
    let meta = fs::symlink_metadata(path).map_err(|_| Error::Unavailable)?;
    check(meta.is_file())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        check(meta.nlink() == 1)?;
    }
    let mut db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_NO_MUTEX
            | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    db.busy_timeout(Duration::from_secs(2))?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (app, version): (i64, i64) = tx.query_row(
        "SELECT application_id,user_version FROM pragma_application_id,pragma_user_version",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if app == 0 && version == 0 {
        let count: i64 = tx.query_row("SELECT COUNT(*) FROM sqlite_schema", [], |r| r.get(0))?;
        check(count == 0)?;
        tx.execute_batch(include_str!("schema.sql"))?;
    } else {
        check(app == 1448035121 && version == 1)?;
    }
    tx.execute_batch(include_str!("dispatch.sql"))?;
    tx.execute_batch(include_str!("decisions.sql"))?;
    tx.execute_batch(include_str!("node_options.sql"))?;
    tx.execute_batch(include_str!("records.sql"))?;
    for p in policy.projects() {
        tx.execute("INSERT INTO agents VALUES (?1,'steward','管家','项目协调','codex') ON CONFLICT(project,id) DO NOTHING",[p])?;
    }
    expire(&tx, clock()?)?;
    tx.commit()?;
    db.execute_batch("PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;")?;
    Ok(db)
}

pub fn expire(db: &Connection, now: i64) -> Result<()> {
    db.execute(
        "UPDATE tool_requests SET state='expired',prompt=NULL,response=NULL,updated=?1
        WHERE prompt IS NOT NULL AND expires<=?1",
        [now],
    )?;
    db.execute(
        "UPDATE tool_requests SET state='cancelled',prompt=NULL,response=NULL,updated=?1
        WHERE prompt IS NOT NULL AND (project,turn) IN
        (SELECT project,id FROM turns WHERE expires<=?1)",
        [now],
    )?;
    db.execute(
        "UPDATE sessions SET paused=1,updated=?1 WHERE (project,id) IN
 (SELECT project,session FROM turns WHERE expires<=?1)",
        [now],
    )?;
    db.execute("UPDATE turns SET status='interrupted',error='offline',updated=?1,lease=NULL,holder=NULL,expires=NULL
 WHERE expires<=?1",[now])?;
    Ok(())
}

fn stored(r: &Row<'_>, i: usize) -> rusqlite::Result<Value> {
    let json: String = r.get(i)?;
    serde_json::from_str(&json).map_err(|_| rusqlite::Error::InvalidQuery)
}

// There is at most one live turn per project. Resolve it once through the
// partial index. A correlated project/session lookup visits every old turn
// when no work is running, even though no transcript is being requested.
const SESSIONS: &str = "
 SELECT s.id,s.title,s.pinned,s.archived,s.paused,s.updated,s.count,
   (SELECT json_group_array(agent ORDER BY position)
      FROM members m WHERE m.project=s.project AND m.session=s.id),
   (SELECT count(*) FROM turns t INDEXED BY heads
      WHERE t.project=s.project AND t.session=s.id AND status='queued'),
   COALESCE(s.id=(SELECT session FROM turns INDEXED BY single_lease
      WHERE project=?1 AND lease IS NOT NULL),0)
 FROM sessions s WHERE s.project=?1";
fn session(row: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(
        json!({"id":row.get::<_,String>(0)?,"title":row.get::<_,String>(1)?,"pinned":row.get::<_,bool>(2)?,
 "archived":row.get::<_,bool>(3)?,"paused":row.get::<_,bool>(4)?,"updatedAt":row.get::<_,i64>(5)?,
 "turnCount":row.get::<_,i64>(6)?,"agentIds":stored(row,7)?,"queued":row.get::<_,i64>(8)?,"active":row.get::<_,bool>(9)?}),
    )
}
pub fn space(db: &Connection, p: &str, now: i64, configured: bool) -> Result<Value> {
    let mut agents = db
        .prepare_cached("SELECT id,name,role,engine FROM agents WHERE project=?1 ORDER BY rowid")?;
    let agents=agents.query_map([p],|r|{
  let id:String=r.get(0)?;
  Ok(json!({"id":id,"name":r.get::<_,String>(1)?,"role":r.get::<_,String>(2)?,"engine":r.get::<_,String>(3)?,"fixed":id=="steward"}))
 })?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut q = db.prepare_cached(&format!("{SESSIONS} ORDER BY s.updated DESC,s.rowid DESC"))?;
    let sessions = q
        .query_map([p], session)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let live = if configured {
        db.query_row(
            "SELECT n.engines,coalesce(i.effort,0),coalesce(i.jpeg,0)
             FROM nodes n LEFT JOIN vo_node_inputs i USING (project,instance,seen)
             WHERE n.project=?1 AND n.seen>?2",
            params![p, now - 45_000],
            |r| {
                let mut inputs = Vec::new();
                if r.get::<_, bool>(1)? {
                    inputs.push("effort");
                }
                if r.get::<_, bool>(2)? {
                    inputs.push("jpeg");
                }
                Ok((stored(r, 0)?, inputs))
            },
        )
        .optional()?
    } else {
        None
    };
    let (engines, inputs) = live.unwrap_or_else(|| (json!([]), Vec::new()));
    Ok(json!({"agents":agents,"sessions":sessions,"engines":engines,"inputs":inputs}))
}

fn page(query: Option<&str>) -> Result<(i64, usize)> {
    let (mut before, mut limit) = (None, None);
    if let Some(raw) = query.filter(|s| !s.is_empty()) {
        for part in raw.split('&') {
            let (key, value) = part.split_once('=').ok_or(Error::Invalid)?;
            check(!value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()))?;
            match key {
                "before" if before.is_none() => {
                    before = Some(value.parse().map_err(|_| Error::Invalid)?)
                }
                "limit" if limit.is_none() => {
                    limit = Some(value.parse().map_err(|_| Error::Invalid)?)
                }
                _ => return Err(Error::Invalid),
            }
        }
    }
    let (before, limit) = (before.unwrap_or(i64::MAX), limit.unwrap_or(40));
    check(before > 0 && (1..=100).contains(&limit))?;
    Ok((before, limit))
}

pub fn detail(db: &Connection, p: &str, id: &str, query: Option<&str>) -> Result<Value> {
    let (before, limit) = page(query)?;
    let session = db.query_row(&format!("{SESSIONS} AND s.id=?2"), params![p, id], session)?;
    let mut history = db.prepare_cached(
        "SELECT id,seq,text,agent,author,status,answer,steps,created,updated,error,usage,
 m.batch,m.position,m.total,m.image_count,m.effort
 FROM turns t LEFT JOIN turn_meta m ON m.project=t.project AND m.turn=t.id
 WHERE t.project=?1 AND session=?2 AND seq<?3 ORDER BY seq DESC LIMIT ?4",
    )?;
    let mut rows = history
        .query_map(params![p, id, before, limit as i64 + 1], |r| {
            let mut v = json!({
                "id": r.get::<_,String>(0)?,
                "seq": r.get::<_,i64>(1)?,
                "text": r.get::<_,String>(2)?,
                "agentId": r.get::<_,String>(3)?,
                "author": r.get::<_,String>(4)?,
                "status": r.get::<_,String>(5)?,
                "answer": r.get::<_,String>(6)?,
                "steps": stored(r,7)?,
                "createdAt": r.get::<_,i64>(8)?,
                "updatedAt": r.get::<_,i64>(9)?
            });
            if let Some(e) = r.get::<_, Option<String>>(10)? {
                v["error"] = Value::String(e);
            }
            if !matches!(r.get_ref(11)?, rusqlite::types::ValueRef::Null) {
                v["usage"] = stored(r, 11)?;
            }
            if let Some(batch) = r.get::<_, Option<String>>(12)? {
                let total:i64 = r.get(14)?;
                let images:i64 = r.get(15)?;
                let effort:String = r.get(16)?;
                if total>1 || images>0 || !effort.is_empty() {
                   v["dispatch"]=json!({"id":batch,"index":r.get::<_,i64>(13)?,"total":total,"images":images});
                   if !effort.is_empty() { v["dispatch"]["effort"]=Value::String(effort); }
                }
            }
            Ok(v)
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let more = rows.len() > limit;
    rows.truncate(limit);
    rows.reverse();
    Ok(json!({"session":session,"turns":rows,"hasMore":more}))
}

pub fn touch(db: &Connection, p: &str, id: &str, now: i64) -> Result<()> {
    db.execute(
        "UPDATE sessions SET updated=?3 WHERE project=?1 AND id=?2",
        params![p, id, now],
    )?;
    Ok(())
}

#[test]
fn listing_sessions_never_walks_terminal_turns() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("schema.sql")).unwrap();
    let mut query = db
        .prepare(&format!("EXPLAIN QUERY PLAN {SESSIONS}"))
        .unwrap();
    let plan = query
        .query_map(["VO"], |row| row.get::<_, String>(3))
        .unwrap()
        .collect::<rusqlite::Result<Vec<_>>>()
        .unwrap()
        .join("\n");
    assert!(plan.contains("single_lease"), "{plan}");
    assert!(plan.contains("heads"), "{plan}");
    assert!(!plan.contains("sqlite_autoindex_turns"), "{plan}");
}
