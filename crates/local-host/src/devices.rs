//! A second browser can read a narrow, short-lived projection. Device
//! credentials never pass through the primary command, resource or node API.
use crate::{
    Host, commands,
    config::{Policy, hash},
    error::{Error, Result, check, conflict_if, decode},
    one,
};
use axum::{
    Json,
    body::{Body, to_bytes},
    http::{Method, request::Parts},
    response::{IntoResponse, Response},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;
use uuid::Uuid;

const PAIR_MS: i64 = 180_000;
const VIEW_MS: i64 = 1_800_000;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Action {
    Start {},
    Approve { id: String, verification: String },
    Revoke { id: String },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Claim {
    code: String,
    name: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Leave {}

fn hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn secret<const N: usize>() -> Result<String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| Error::Unavailable)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
fn label(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.trim() == name
        && !name.chars().any(|c| c.is_control() ||
            matches!(c,'\u{061c}'|'\u{200b}'..='\u{200f}'|'\u{2028}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}'))
}

pub async fn handle(host: &Host, route: &[&str], parts: &Parts, body: Body) -> Result<Response> {
    let h = &parts.headers;
    let auth = one(h, "authorization")?;
    let key = one(h, "idempotency-key")?;
    let get = parts.method == Method::GET;
    check(parts.uri.query().is_none())?;
    if !get {
        if parts.method != Method::POST {
            return Err(Error::Missing);
        }
        if one(h, "origin")? != Some(host.policy.origin.as_str()) {
            return Err(Error::Forbidden);
        }
        check(one(h, "content-type")?.is_some_and(|s| {
            s.split(';')
                .next()
                .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("application/json"))
        }))?;
    }
    let data = tokio::time::timeout(Duration::from_secs(10), to_bytes(body, 1024))
        .await
        .map_err(|_| Error::Invalid)?
        .map_err(|_| Error::TooLarge)?;
    check(!get || data.is_empty())?;
    let result = if let ["projects", project, "devices"] = route {
        let primary = auth
            .and_then(|s| s.strip_prefix("Bearer "))
            .ok_or(Error::Unauthorized)?;
        let user = host.policy.user(&hash(primary.as_bytes()))?;
        host.transaction(|db, now| {
            host.policy.project_role(db, user, project)?;
            let (binding, _) = host.policy.device_identity(db, &user.id, project)?;
            let owner = Owner {
                project,
                user: &user.id,
                binding,
            };
            if get {
                check(key.is_none())?;
                owner.list(db, now)
            } else {
                let key = key.filter(|v| commands::uuid(v)).ok_or(Error::Invalid)?;
                let action: Action = decode(&data)?;
                owner.update(db, now, key, action)
            }
        })?
    } else if !get && route == ["devices", "claim"] {
        check(auth.is_none() && key.is_none())?;
        let input: Claim = decode(&data)?;
        check(hex(&input.code, 20) && label(&input.name))?;
        host.transaction(|db, now| claim(&host.policy, db, now, input))?
    } else {
        let credential = auth
            .and_then(|s| s.strip_prefix("Device "))
            .filter(|s| hex(s, 64))
            .ok_or(Error::Unauthorized)?;
        check(key.is_none())?;
        match (get, route) {
            (true, ["devices", "state" | "space"]) => (),
            (true, ["devices", "sessions", id]) => check(commands::uuid(id))?,
            (false, ["devices", "leave"]) => {
                decode::<Leave>(&data)?;
            }
            _ => return Err(Error::Missing),
        }
        let digest = hash(credential.as_bytes());
        host.transaction(|db, now| access(&host.policy, db, now, &digest, route))?
    };
    Ok(Json(result).into_response())
}

struct Owner<'a> {
    project: &'a str,
    user: &'a str,
    binding: [u8; 32],
}
impl Owner<'_> {
    fn list(&self, db: &Connection, now: i64) -> Result<Value> {
        let mut q = db.prepare_cached(
            "SELECT id,name,expires,CASE WHEN device IS NULL THEN 'issued'
              WHEN verification IS NOT NULL THEN 'pending' ELSE 'active' END
             FROM vo_devices WHERE project=?1 AND owner=?2 AND binding=?3 AND expires>?4
             ORDER BY expires,id",
        )?;
        let devices = q
            .query_map(params![self.project, self.user, self.binding, now], |row| {
                Ok(
                    json!({"id":row.get::<_,String>(0)?, "name":row.get::<_,String>(1)?,
                "expiresAt":row.get::<_,i64>(2)?, "state":row.get::<_,String>(3)?}),
                )
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(json!({"now":now,"devices":devices}))
    }

    fn start(&self, db: &Connection, now: i64, key: &str) -> Result<Value> {
        db.execute("DELETE FROM vo_devices WHERE expires<=?1", [now])?;
        let key = key.to_ascii_lowercase();
        let (count, replay): (i64, bool) = db.query_row(
            "SELECT count(*) FILTER (WHERE binding=?4),count(*) FILTER (WHERE receipt=?3)>0
             FROM vo_devices WHERE project=?1 AND owner=?2",
            params![self.project, self.user, key, self.binding],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        conflict_if(count >= 5 || replay)?;
        let id = Uuid::new_v4().to_string();
        let code = secret::<10>()?;
        let expires = now + PAIR_MS;
        db.execute(
            "INSERT INTO vo_devices(id,project,owner,binding,receipt,expires,invitation)
             VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![
                id,
                self.project,
                self.user,
                self.binding,
                key,
                expires,
                hash(code.as_bytes())
            ],
        )?;
        Ok(json!({"id":id,"code":code,"now":now,"expiresAt":expires}))
    }

    fn update(&self, db: &Connection, now: i64, key: &str, action: Action) -> Result<Value> {
        let (id, verification) = match action {
            Action::Start {} => return self.start(db, now, key),
            Action::Approve { id, verification } => {
                check(hex(&verification, 8))?;
                (id, Some(verification))
            }
            Action::Revoke { id } => (id, None),
        };
        check(commands::uuid(&id))?;
        let expected: Option<Vec<u8>> = db.query_row(
            "SELECT verification FROM vo_devices
             WHERE id=?1 AND project=?2 AND owner=?3 AND binding=?4 AND expires>?5",
            params![id, self.project, self.user, self.binding, now],
            |r| r.get(0),
        )?;
        if let Some(value) = verification {
            let confirmed = expected.ok_or(Error::Conflict)? == hash(value.as_bytes());
            if confirmed {
                db.execute(
                    "UPDATE vo_devices SET verification=NULL,expires=?1 WHERE id=?2",
                    params![now + VIEW_MS, id],
                )?;
            } else {
                // A wrong verification burns the request. Return success so the delete commits.
                db.execute("DELETE FROM vo_devices WHERE id=?1", [&id])?;
            }
            Ok(json!({"confirmed":confirmed}))
        } else {
            db.execute("DELETE FROM vo_devices WHERE id=?1", [&id])?;
            Ok(json!({"id":id}))
        }
    }
}

struct Record {
    id: String,
    project: String,
    owner: String,
    binding: Vec<u8>,
    expires: i64,
    pending: bool,
}
impl Record {
    fn load(db: &Connection, digest: &[u8; 32], invitation: bool, now: i64) -> Result<Self> {
        let query = if invitation {
            "SELECT id,project,owner,binding,expires,verification IS NOT NULL FROM vo_devices WHERE invitation=?1"
        } else {
            "SELECT id,project,owner,binding,expires,verification IS NOT NULL FROM vo_devices WHERE device=?1"
        };
        db.query_row(query, [digest], |r| {
            Ok(Self {
                id: r.get(0)?,
                project: r.get(1)?,
                owner: r.get(2)?,
                binding: r.get(3)?,
                expires: r.get(4)?,
                pending: r.get(5)?,
            })
        })
        .optional()?
        .filter(|r| r.expires > now)
        .ok_or(Error::Unauthorized)
    }
    fn project_name(&self, policy: &Policy, db: &Connection) -> Result<String> {
        let (binding, name) = policy.device_identity(db, &self.owner, &self.project)?;
        if binding != self.binding.as_slice() {
            return Err(Error::Unauthorized);
        }
        Ok(name)
    }
}
fn claim(policy: &Policy, db: &Connection, now: i64, input: Claim) -> Result<Value> {
    let record = Record::load(db, &hash(input.code.as_bytes()), true, now)?;
    record.project_name(policy, db)?;
    let token = secret::<32>()?;
    let verification = secret::<4>()?;
    db.execute(
        "UPDATE vo_devices SET invitation=NULL,device=?1,verification=?2,name=?3 WHERE id=?4",
        params![
            hash(token.as_bytes()),
            hash(verification.as_bytes()),
            input.name,
            record.id
        ],
    )?;
    Ok(json!({"token":token, "verification":verification,"now":now,"expiresAt":record.expires}))
}
fn access(
    policy: &Policy,
    db: &Connection,
    now: i64,
    digest: &[u8; 32],
    route: &[&str],
) -> Result<Value> {
    let record = Record::load(db, digest, false, now)?;
    let name = record.project_name(policy, db)?;
    let p = record.project.as_str();
    match route {
        ["devices", "leave"] => {
            db.execute("DELETE FROM vo_devices WHERE id=?1", [record.id])?;
            Ok(json!({"left":true}))
        }
        ["devices", "state"] if record.pending => {
            Ok(json!({"state":"pending","now":now,"expiresAt":record.expires}))
        }
        ["devices", "state"] => Ok(
            json!({"state":"active","now":now,"expiresAt":record.expires,"project":{"id":p,"name":name}}),
        ),
        _ if record.pending => Err(Error::Forbidden),
        ["devices", "space"] => space(db, p),
        ["devices", "sessions", id] => detail(db, p, id),
        _ => Err(Error::Missing),
    }
}

// Project only the displayed fields. In particular no node handles, agent
// context, attachments, private resources, usage, tool arguments or leases.
fn space(db: &Connection, p: &str) -> Result<Value> {
    let mut q = db.prepare_cached(
        "SELECT s.id,s.title,s.updated,s.count,s.paused,
          COALESCE(s.id=(SELECT session FROM turns INDEXED BY single_lease
            WHERE project=?1 AND lease IS NOT NULL),0),
          (SELECT count(*) FROM turns t INDEXED BY heads
           WHERE t.project=?1 AND t.session=s.id AND status='queued')
         FROM sessions s WHERE s.project=?1 AND s.archived=0
         ORDER BY s.updated DESC,s.rowid DESC LIMIT 100",
    )?;
    let sessions = q.query_map([p], |r| Ok(json!({
        "id":r.get::<_,String>(0)?, "title":r.get::<_,String>(1)?, "updatedAt":r.get::<_,i64>(2)?,
        "turnCount":r.get::<_,i64>(3)?, "paused":r.get::<_,bool>(4)?,
        "active":r.get::<_,bool>(5)?, "queued":r.get::<_,i64>(6)?
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"sessions":sessions}))
}
fn detail(db: &Connection, p: &str, id: &str) -> Result<Value> {
    let title: String = db.query_row(
        "SELECT title FROM sessions WHERE project=?1 AND id=?2 AND archived=0",
        params![p, id],
        |r| r.get(0),
    )?;
    let mut q = db.prepare_cached(
        "SELECT seq,status,text,answer,updated FROM turns
         WHERE project=?1 AND session=?2 ORDER BY seq DESC LIMIT 20",
    )?;
    let mut turns = q.query_map(params![p,id], |r| Ok(json!({
        "seq":r.get::<_,i64>(0)?, "status":r.get::<_,String>(1)?, "text":r.get::<_,String>(2)?,
        "answer":r.get::<_,String>(3)?, "updatedAt":r.get::<_,i64>(4)?
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    turns.reverse();
    Ok(json!({"title":title,"turns":turns}))
}

#[cfg(test)]
#[path = "devices_tests.rs"]
mod tests;
