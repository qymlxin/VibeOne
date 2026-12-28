//! Read only the authorized session index on the existing WAL reader.
use crate::{
    config::{Policy, User},
    error::{Error, Result, check},
    search::Reader,
};
use rusqlite::params;
use serde_json::{Value, json};

const PAGE: i64 = 24;
const PROJECTION:&str="
WITH live AS MATERIALIZED (
 SELECT project,session FROM turns INDEXED BY single_lease
  WHERE project IN (SELECT value FROM json_each(?1)) AND lease IS NOT NULL
), states AS MATERIALIZED (
 SELECT s.project,s.id,s.updated,s.paused,l.session IS NOT NULL AS active,
        (SELECT count(*) FROM turns t INDEXED BY heads
          WHERE t.project=s.project AND t.session=s.id AND status='queued') AS queued
 FROM sessions s LEFT JOIN live l ON s.project=l.project AND s.id=l.session
 WHERE s.archived=0 AND s.project IN (SELECT value FROM json_each(?1))
), ranked AS MATERIALIZED (
 SELECT *,CASE WHEN active THEN 1 WHEN paused OR queued>0 THEN 2 ELSE 3 END AS state FROM states
), totals AS (
 SELECT count(*) FILTER(WHERE state=1),count(*) FILTER(WHERE state=2),count(*) FILTER(WHERE state=3)
 FROM ranked
), page AS (
 SELECT * FROM ranked WHERE ?2=0 OR state=?2 ORDER BY state,updated DESC,project,id LIMIT ?3 OFFSET ?4
)
SELECT totals.*,p.project,p.id,s.title,p.updated,p.active,p.paused,p.queued
 FROM totals LEFT JOIN page p ON 1 LEFT JOIN sessions s ON s.project=p.project AND s.id=p.id
 ORDER BY p.state,p.updated DESC,p.project,p.id";

pub async fn list(
    reader: &Reader,
    policy: &Policy,
    user: &User,
    filter: &str,
    page: &str,
) -> Result<Value> {
    let state = match filter {
        "all" => 0,
        "active" => 1,
        "waiting" => 2,
        "recent" => 3,
        _ => return Err(Error::Invalid),
    };
    check(
        !page.is_empty()
            && page.len() <= 6
            && (page == "0" || !page.starts_with('0'))
            && page.bytes().all(|b| b.is_ascii_digit()),
    )?;
    let offset = page.parse::<i64>().map_err(|_| Error::Invalid)? * PAGE;
    let mut projects: Vec<String> = policy
        .assigned(user)
        .map(|(p, _, _)| p.to_owned())
        .collect();
    let owner = policy.personal_root.as_ref().map(|_| user.id.clone());
    reader.read_snapshot(move |db,stopped|{
        if let Some(owner)=owner{
            let mut q=db.prepare_cached("SELECT id FROM vo_personal_projects WHERE owner=?1 AND archived=0")?;
            for id in q.query_map([owner],|r|r.get::<_,String>(0))? {
                projects.push(id?);
            }
        }
        let scope=serde_json::to_string(&projects).map_err(|_|Error::Unavailable)?;
        let mut q=db.prepare_cached(PROJECTION)?;
        let mut rows=q.query(params![scope,state,PAGE,offset])?;
        let mut counts=Value::Null;
        let mut items=Vec::new();
        while let Some(r)=rows.next()?{
            if stopped(){return Err(Error::Unavailable)}
            if counts.is_null(){
                counts=json!({"active":r.get::<_,i64>(0)?,"waiting":r.get::<_,i64>(1)?,"recent":r.get::<_,i64>(2)?});
            }
            if let Some(project)=r.get::<_,Option<String>>(3)?{
                items.push(json!({"project":project,"id":r.get::<_,String>(4)?,"title":r.get::<_,String>(5)?,
                "updatedAt":r.get::<_,i64>(6)?,"active":r.get::<_,bool>(7)?,"paused":r.get::<_,bool>(8)?,"queued":r.get::<_,i64>(9)?}));
            }
        }
        Ok(json!({"counts":counts,"items":items}))
    }).await
}
