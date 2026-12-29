//! Project text belongs to its collection. Only the owning panel interprets it.
use crate::{
    commands::uuid,
    error::{Error, Result, check, conflict_if},
};
use rusqlite::{Connection, params};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

fn collection_name(name: &str) -> bool {
    name.len() <= 32
        && name.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
}

fn canonical(id: &str) -> bool {
    uuid(id) && !id.bytes().any(|b| b.is_ascii_uppercase())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Save {
    collection: String,
    id: String,
    previous: String,
    value: String,
}

impl Save {
    pub fn save(self, db: &Connection, project: &str, now: i64) -> Result<String> {
        check(
            collection_name(&self.collection)
                && canonical(&self.id)
                && (self.previous.is_empty() || canonical(&self.previous))
                && !self.value.trim().is_empty()
                && !self.value.contains('\0'),
        )?;
        if self.value.len() > 24 * 1024 {
            return Err(Error::TooLarge);
        }
        // The command already holds BEGIN IMMEDIATE through receipt insertion.
        // Exclude the replaced value so edits still work at the project limit.
        let (current, count, used): (String, i64, i64) = db.query_row(
            "SELECT coalesce(max(revision) FILTER (WHERE collection=?2 AND id=?3),''),
                    count(*),
                    coalesce(sum(octet_length(value)) FILTER (WHERE collection<>?2 OR id<>?3),0)
             FROM vo_project_records WHERE project=?1",
            params![project, self.collection, self.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        conflict_if(current != self.previous)?;
        if (current.is_empty() && count >= 512) || used + self.value.len() as i64 > 4 * 1024 * 1024
        {
            return Err(Error::TooLarge);
        }
        let revision = Uuid::new_v4().to_string();
        db.execute(
            "INSERT INTO vo_project_records(project,collection,id,revision,updated,value)
             VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(project,collection,id) DO UPDATE SET
                revision=excluded.revision,updated=excluded.updated,value=excluded.value",
            params![project, self.collection, self.id, revision, now, self.value],
        )?;
        Ok(revision)
    }
}

pub fn list(
    db: &Connection,
    project: &str,
    collection: &str,
    stopped: &dyn Fn() -> bool,
) -> Result<Value> {
    check(collection_name(collection))?;
    let mut query = db.prepare_cached(
        "SELECT id,revision,updated,value FROM vo_project_records
         WHERE project=?1 AND collection=?2 ORDER BY updated DESC,id",
    )?;
    let mut rows = query.query(params![project, collection])?;
    let mut items = Vec::new();
    while let Some(row) = rows.next()? {
        if stopped() {
            return Err(Error::Unavailable);
        }
        items.push(json!({
            "id":row.get::<_,String>(0)?,
            "revision":row.get::<_,String>(1)?,
            "updatedAt":row.get::<_,i64>(2)?,
            "value":row.get::<_,String>(3)?,
        }));
    }
    Ok(json!({"items":items}))
}
