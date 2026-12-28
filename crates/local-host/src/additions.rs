//! Optional projections fetched explicitly by a primary user. No session
//! context, raw node events or source identifiers are part of these payloads.
use crate::{
    commands::uuid,
    config::User,
    error::{Error, Result, check},
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

fn offset(s: &str) -> Result<u32> {
    let parsed: u32 = s.parse().map_err(|_| Error::Invalid)?;
    check(parsed.to_string() == s && parsed <= 1_000_000)?;
    Ok(parsed)
}

fn page(mut items: Vec<Value>, size: usize) -> Value {
    let more = items.len() > size;
    items.truncate(size);
    json!({"items":items,"more":more})
}

fn library(db: &Connection, p: &str, owner: &str, entry: Option<&str>, skip: u32) -> Result<Value> {
    let installed: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='vo_library')",
        [],
        |r| r.get(0),
    )?;
    if let Some(id) = entry {
        check(uuid(id))?;
        if !installed {
            return Err(Error::Missing);
        }
        db.query_row(
            "SELECT 1 FROM vo_library WHERE id=?1 AND project=?2 AND owner=?3",
            params![id, p, owner],
            |_| Ok(()),
        )?;
        let mut q = db.prepare_cached(
            "SELECT seq,kind,timestamp,sender,sender_index,text,bytes
            FROM vo_library_entries WHERE archive=?1 AND seq>?2 ORDER BY seq LIMIT 13",
        )?;
        let items=q.query_map(params![id,skip], |r| Ok(json!({
            "seq":r.get::<_,i64>(0)?, "kind":r.get::<_,String>(1)?,
            "timestamp":r.get::<_,i64>(2)?, "sender":r.get::<_,String>(3)?,
            "senderIndex":r.get::<_,i64>(4)?, "text":r.get::<_,String>(5)?, "bytes":r.get::<_,i64>(6)?,
        })))?.collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(page(items, 12));
    }
    if !installed {
        return Ok(page(vec![], 32));
    }
    let mut q = db.prepare_cached(
        "SELECT id,title,kind,updated,count FROM vo_library
        WHERE project=?1 AND owner=?2 ORDER BY updated DESC,id LIMIT 33 OFFSET ?3",
    )?;
    let items=q.query_map(params![p,owner,skip],|r|Ok(json!({
        "id":r.get::<_,String>(0)?, "title":r.get::<_,String>(1)?, "kind":r.get::<_,String>(2)?,
        "updated":r.get::<_,i64>(3)?, "count":r.get::<_,i64>(4)?
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(page(items, 32))
}

pub fn resource(db: &Connection, p: &str, kind: &str, id: &str, user: &User) -> Result<Value> {
    match kind {
        "library" => library(db, p, &user.id, None, offset(id)?),
        "archive" => {
            let (record, skip) = id.split_once('.').ok_or(Error::Invalid)?;
            library(db, p, &user.id, Some(record), offset(skip)?)
        }
        "inbox" if id == "current" => {
            crate::commands::decisions::inbox(db, p, &user.id, crate::store::clock()?)
        }
        "images" => Ok(json!({"images":crate::commands::images::read(db,p,id)?})),
        "queue" => {
            check(uuid(id))?;
            db.query_row(
                "SELECT 1 FROM sessions WHERE project=?1 AND id=?2",
                params![p, id],
                |_| Ok(()),
            )?;
            let mut q = db.prepare_cached(
                "SELECT t.id,t.seq,t.agent,t.text,coalesce(m.actor=?3 AND m.total=1,0)
                FROM turns t LEFT JOIN turn_meta m ON m.project=t.project AND m.turn=t.id
                LEFT JOIN turn_order o ON o.project=t.project AND o.turn=t.id
                WHERE t.project=?1 AND t.session=?2 AND t.status='queued' ORDER BY coalesce(o.place,t.seq) LIMIT 20",
            )?;
            let items = q
                .query_map(params![p, id, user.id], |r| {
                    Ok(json!({
                        "id":r.get::<_,String>(0)?,"seq":r.get::<_,i64>(1)?,
                        "agentId":r.get::<_,String>(2)?,"text":r.get::<_,String>(3)?,
                        "editable":r.get::<_,bool>(4)?
                    }))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(json!({"items":items}))
        }
        _ => Err(Error::Missing),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_is_opt_in_bounded_and_owner_scoped() {
        let db = Connection::open_in_memory().unwrap();
        let owner: User =
            serde_json::from_value(json!({"id":"owner","name":"User","key":"TEST"})).unwrap();
        let id = "60000000-0000-4000-8000-000000000001";
        let read = |kind: &str, arg: &str| resource(&db, "VO", kind, arg, &owner);
        assert_eq!(
            read("library", "0").unwrap(),
            json!({"items":[],"more":false})
        );
        for bad in ["", "-1", "+1", "1e2", "00", "1000001"] {
            assert_eq!(read("library", bad), Err(Error::Invalid));
        }
        db.execute_batch("CREATE TABLE vo_library(id TEXT PRIMARY KEY,project,owner,title,kind,updated,count,source_hash);
            CREATE TABLE vo_library_entries(archive,seq,kind,timestamp,sender,sender_index,text,bytes);
            INSERT INTO vo_library VALUES('other','VO','someone','private','group',1,1,'x');").unwrap();
        db.execute(
            "INSERT INTO vo_library VALUES(?1,'VO','owner','旧对话','group',10,13,'secret-source')",
            [id],
        )
        .unwrap();
        for i in 1..=13 {
            db.execute(
                "INSERT INTO vo_library_entries VALUES(?1,?2,'user',10,'A',1,'safe',4)",
                params![id, i],
            )
            .unwrap();
        }
        let list = read("library", "0").unwrap();
        assert_eq!(list["items"].as_array().unwrap().len(), 1);
        assert!(!list.to_string().contains("secret"));
        let a = read("archive", &format!("{id}.0")).unwrap();
        assert_eq!(a["items"].as_array().unwrap().len(), 12);
        assert_eq!(a["more"], true);
        let b = read("archive", &format!("{id}.12")).unwrap();
        assert_eq!(b["items"][0]["seq"], 13);
        assert_eq!(b["more"], false);
        for (project, user) in [("VO", "another"), ("else", "owner")] {
            assert_eq!(
                library(&db, project, user, Some(id), 0),
                Err(Error::Missing)
            );
        }
    }
}
