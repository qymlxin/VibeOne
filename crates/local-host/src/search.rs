//! Bounded literal lookup uses one separate read-only WAL connection.
//! Neither the SQL statements nor the application logs contain search terms.
use crate::{
    commands,
    error::{Error, Result, check, decode},
    projects,
};
use rusqlite::{Connection, OpenFlags, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::Mutex;

const MAX_ROWS: i64 = 4096;
const MAX_BYTES: i64 = 1 << 20;
const MAX_HITS: usize = 20;
const DEADLINE: Duration = Duration::from_secs(4);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    query: String,
    before: Option<String>,
}

pub struct Reader(Arc<Mutex<Option<Connection>>>);
struct Stop(Arc<AtomicBool>);
impl Drop for Stop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

impl Reader {
    pub fn open(writer: &Connection) -> Result<Self> {
        writer.execute_batch(
            "CREATE INDEX IF NOT EXISTS vo_lookup_order ON turns(project,ordinal DESC)",
        )?;
        let path = writer.path().ok_or(Error::Invalid)?;
        let original = fs::symlink_metadata(path).map_err(|_| Error::Invalid)?;
        check(original.is_file())?;
        let reader = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY
                | OpenFlags::SQLITE_OPEN_NO_MUTEX
                | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let opened = fs::symlink_metadata(path).map_err(|_| Error::Invalid)?;
            check(
                opened.is_file()
                    && opened.nlink() == 1
                    && original.dev() == opened.dev()
                    && original.ino() == opened.ino(),
            )?;
        }
        reader.busy_timeout(Duration::from_millis(250))?;
        reader.execute_batch("PRAGMA trusted_schema=OFF;PRAGMA query_only=ON;")?;
        let valid: bool = reader.query_row(
            "SELECT application_id=1448035121 AND user_version=1 AND journal_mode='wal'
           FROM pragma_application_id,pragma_user_version,pragma_journal_mode",
            [],
            |r| r.get(0),
        )?;
        check(valid)?;
        Ok(Self(Arc::new(Mutex::new(Some(reader)))))
    }

    pub async fn close(&self) {
        // A cancelled request can leave a blocking scan unwinding. Wait for
        // its guard and drop the connection here even if an Arc still exists.
        drop(self.0.lock().await.take());
    }

    pub async fn lookup(&self, project: &str, owner: Option<String>, body: &[u8]) -> Result<Value> {
        let Input { query, before } = decode(body)?;
        let query = query.trim();
        check(
            !query.is_empty()
                && query.chars().count() <= 80
                && !query.contains(char::is_control)
                && before.as_deref().is_none_or(commands::uuid),
        )?;
        let needle = query.to_ascii_lowercase();
        self.snapshot(project, owner, move |db, p, stop| {
            scan(db, p, &needle, before.as_deref(), stop)
        })
        .await
    }

    pub async fn snapshot(
        &self,
        project: &str,
        owner: Option<String>,
        read: impl FnOnce(&Connection, &str, &dyn Fn() -> bool) -> Result<Value> + Send + 'static,
    ) -> Result<Value> {
        let p = project.to_owned();
        self.read_snapshot(move |tx, stopped| {
            if let Some(owner) = owner {
                projects::name(tx, &owner, &p)?;
            }
            read(tx, &p, stopped)
        })
        .await
    }

    pub async fn read_snapshot(
        &self,
        read: impl FnOnce(&Connection, &dyn Fn() -> bool) -> Result<Value> + Send + 'static,
    ) -> Result<Value> {
        let stop = Stop(Arc::new(AtomicBool::new(false)));
        let cancelled = stop.0.clone();
        let deadline = Instant::now() + DEADLINE;
        // Obtain the single reader asynchronously before asking Tokio for a
        // blocking worker. Dropped requests stop at the next row boundary.
        tokio::time::timeout(DEADLINE, async {
            let mut db = self.0.clone().lock_owned().await;
            tokio::task::spawn_blocking(move || {
                let tx = db.as_mut().ok_or(Error::Unavailable)?.transaction()?;
                let stopped = || cancelled.load(Ordering::Relaxed) || Instant::now() >= deadline;
                if stopped() {
                    return Err(Error::Unavailable);
                }
                let value = read(&tx, &stopped)?;
                tx.commit()?;
                Ok(value)
            })
            .await
            .map_err(|_| Error::Unavailable)?
        })
        .await
        .map_err(|_| Error::Unavailable)?
    }
}

fn snippet(text: &str, needle: &str, fold: bool) -> Option<String> {
    let found = if fold {
        text.to_ascii_lowercase().find(needle)?
    } else {
        text.find(needle)?
    };
    let tail = found + needle.len();
    let start = text[..found]
        .char_indices()
        .rev()
        .nth(39)
        .map_or(0, |(i, _)| i);
    let end = text[tail..]
        .char_indices()
        .nth(40)
        .map_or(text.len(), |(i, _)| i + tail);
    Some(format!(
        "{}{}{}",
        if start > 0 { "…" } else { "" },
        &text[start..end],
        if end < text.len() { "…" } else { "" }
    ))
}

// The CROSS JOIN keeps the project/order index on the outer side, including
// when a project has many old sessions and a sparse term has no matches.
const SELECT: &str = "
 SELECT t.id, t.session, t.seq, t.updated, s.title, s.archived,
        octet_length(t.text)+octet_length(t.answer),
        CASE WHEN NOT s.archived AND octet_length(t.text)<=?4 THEN t.text END,
        CASE WHEN NOT s.archived AND octet_length(t.answer)<=?4 THEN t.answer END
 FROM turns t INDEXED BY vo_lookup_order
 CROSS JOIN sessions s ON s.project=t.project AND s.id=t.session
 WHERE t.project=?1 AND t.ordinal<?2 ORDER BY t.ordinal DESC LIMIT ?3";

fn scan(
    db: &Connection,
    project: &str,
    needle: &str,
    before: Option<&str>,
    stop: impl Fn() -> bool,
) -> Result<Value> {
    let edge = if let Some(id) = before {
        db.query_row(
            "SELECT ordinal FROM turns WHERE project=?1 AND id=?2",
            params![project, id],
            |r| r.get::<_, i64>(0),
        )?
    } else {
        i64::MAX
    };
    let mut query = db.prepare_cached(SELECT)?;
    let mut rows = query.query(params![project, edge, MAX_ROWS + 1, MAX_BYTES])?;
    let mut items = Vec::new();
    let mut scanned = 0i64;
    let mut bytes = 0i64;
    let mut cursor = String::new();
    let mut more = false;
    let fold = needle.bytes().any(|c| c.is_ascii_lowercase());
    while let Some(row) = rows.next()? {
        if stop() {
            return Err(Error::Unavailable);
        }
        let archived: bool = row.get(5)?;
        let size = if archived { 0 } else { row.get::<_, i64>(6)? };
        if scanned >= MAX_ROWS || items.len() >= MAX_HITS || bytes + size > MAX_BYTES {
            if scanned == 0 {
                return Err(Error::TooLarge);
            }
            more = true;
            break;
        }
        scanned += 1;
        bytes += size;
        let text = |i: usize| row.get_ref(i)?.as_str().map_err(|_| Error::Unavailable);
        cursor.clear();
        cursor.push_str(text(0)?);
        if archived {
            continue;
        }
        for (column, source) in [(7, "text"), (8, "answer")] {
            if let Some(snippet) = snippet(text(column)?, needle, fold) {
                items.push(json!({"sessionId":text(1)?,"title":text(4)?,
                    "seq":row.get::<_,i64>(2)?, "updatedAt":row.get::<_,i64>(3)?,
                    "source":source, "snippet":snippet
                }));
                break;
            }
        }
    }
    let mut result = json!({"items":items,"scanned":scanned});
    if more {
        result["before"] = Value::String(cursor)
    }
    Ok(result)
}
