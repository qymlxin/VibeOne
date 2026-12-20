use crate::{
    config::{Role, User, hash},
    error::{Error, Result, check, conflict_if, decode},
    store::touch,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(tag = "type", deny_unknown_fields, rename_all_fields = "camelCase")]
enum Command {
    #[serde(rename = "agent.create")]
    AgentCreate {
        name: String,
        role: String,
        engine: String,
    },
    #[serde(rename = "agent.edit")]
    AgentEdit {
        id: String,
        name: String,
        role: String,
    },
    #[serde(rename = "agent.remove")]
    AgentRemove { id: String },
    #[serde(rename = "session.create")]
    SessionCreate {
        title: String,
        agent_ids: Vec<String>,
    },
    #[serde(rename = "session.rename")]
    SessionRename { id: String, title: String },
    #[serde(rename = "session.pin")]
    Pin { id: String, value: bool },
    #[serde(rename = "session.pause")]
    Pause { id: String, value: bool },
    #[serde(rename = "session.archive")]
    Archive { id: String, value: bool },
    #[serde(rename = "session.reset")]
    Reset { id: String },
    #[serde(rename = "turn.send")]
    Send {
        id: String,
        text: String,
        agent_id: Option<String>,
    },
    #[serde(rename = "turn.cancel")]
    Cancel { id: String },
}
fn valid(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.len() <= max && !s.contains('\0')
}
pub fn uuid(id: &str) -> bool {
    id.len() == 36
        && Uuid::parse_str(id).is_ok_and(|u| u.hyphenated().to_string().eq_ignore_ascii_case(id))
}
fn agent(id: &str) -> bool {
    id == "steward" || uuid(id)
}
fn new_id() -> String {
    Uuid::new_v4().to_string()
}

pub struct Scope<'a> {
    pub project: &'a str,
    pub user: &'a User,
    pub role: Role,
}
pub fn apply(db: &Connection, scope: Scope<'_>, key: &str, raw: &[u8], now: i64) -> Result<Value> {
    let Scope {
        project: p,
        user,
        role: permission,
    } = scope;
    if permission == Role::Viewer {
        return Err(Error::Forbidden);
    }
    check(uuid(key))?;
    let key = key.to_ascii_lowercase();
    let cmd: Command = decode(raw)?;
    if matches!(
        cmd,
        Command::AgentCreate { .. } | Command::AgentEdit { .. } | Command::AgentRemove { .. }
    ) && permission != Role::Admin
    {
        return Err(Error::Forbidden);
    }
    let digest = hash(raw);
    let previous = db
        .query_row(
            "SELECT fingerprint,result FROM receipts WHERE project=?1 AND actor=?2 AND key=?3",
            params![p, user.id, key],
            |r| Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    if let Some((prior, id)) = previous {
        conflict_if(prior != digest)?;
        return Ok(json!({"id":id}));
    }

    let id = match cmd {
        Command::AgentCreate { name, role, engine } => {
            check(
                valid(&name, 64)
                    && valid(&role, 2048)
                    && matches!(engine.as_str(), "codex" | "claude"),
            )?;
            let id = new_id();
            db.execute(
                "INSERT INTO agents VALUES (?1,?2,?3,?4,?5)",
                params![p, id, name.trim(), role.trim(), engine],
            )?;
            id
        }
        Command::AgentEdit { id, name, role } => {
            check(agent(&id) && valid(&name, 64) && valid(&role, 2048))?;
            conflict_if(id == "steward")?;
            let active: bool = db.query_row(
                "SELECT EXISTS(SELECT 1 FROM members m JOIN turns t
                 ON t.project=m.project AND t.session=m.session
                 WHERE m.project=?1 AND m.agent=?2 AND t.lease IS NOT NULL)",
                params![p, id],
                |r| r.get(0),
            )?;
            conflict_if(active)?;
            if db.execute(
                "UPDATE agents SET name=?3,role=?4 WHERE project=?1 AND id=?2",
                params![p, id, name.trim(), role.trim()],
            )? == 0
            {
                return Err(Error::Missing);
            }
            id
        }
        Command::AgentRemove { id } => {
            check(agent(&id))?;
            conflict_if(id == "steward")?;
            if db.execute(
                "DELETE FROM agents WHERE project=?1 AND id=?2",
                params![p, id],
            )? == 0
            {
                return Err(Error::Missing);
            }
            id
        }
        Command::SessionCreate { title, agent_ids } => {
            check(valid(&title, 240) && (1..=8).contains(&agent_ids.len()))?;
            let id = new_id();
            db.execute(
                "INSERT INTO sessions(project,id,title,updated) VALUES(?1,?2,?3,?4)",
                params![p, id, title.trim(), now],
            )?;
            for (i, a) in agent_ids.iter().enumerate() {
                check(agent(a) && !agent_ids[..i].contains(a))?;
                db.execute(
                    "INSERT INTO members(project,session,agent,position) VALUES(?1,?2,?3,?4)",
                    params![p, id, a, i as i64],
                )?;
            }
            id
        }
        Command::Cancel { id } => {
            check(uuid(&id))?;
            let (session, status): (String, String) = db.query_row(
                "SELECT session,status FROM turns WHERE project=?1 AND id=?2",
                params![p, id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let next = match status.as_str() {
                "queued" => "cancelled",
                "running" => {
                    db.execute(
                        "UPDATE sessions SET paused=1 WHERE project=?1 AND id=?2",
                        params![p, session],
                    )?;
                    "cancelling"
                }
                _ => return Err(Error::Conflict),
            };
            db.execute(
                "UPDATE turns SET status=?3,updated=?4 WHERE project=?1 AND id=?2",
                params![p, id, next, now],
            )?;
            touch(db, p, &session, now)?;
            id
        }
        Command::Send { id, text, agent_id } => {
            check(uuid(&id) && valid(&text, 32000))?;
            let (archived, seq): (bool, i64) = db.query_row(
                "SELECT archived,count+1 FROM sessions WHERE project=?1 AND id=?2",
                params![p, id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            conflict_if(archived)?;
            let agent_id = agent_id.unwrap_or_default();
            check(agent_id.is_empty() || agent(&agent_id))?;
            let chosen: String = db
                .query_row(
                    "SELECT agent FROM members WHERE project=?1 AND session=?2
                 AND (agent=?3 OR ?3='') ORDER BY position LIMIT 1",
                    params![p, id, agent_id],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or(Error::Conflict)?;
            let count: i64 = db.query_row(
                "SELECT COUNT(*) FROM turns WHERE project=?1 AND session=?2 AND status='queued'",
                params![p, id],
                |r| r.get(0),
            )?;
            if count >= 20 {
                return Err(Error::Full);
            }
            let turn = new_id();
            db.execute(
                "INSERT INTO turns(project,session,id,seq,agent,author,text,status,created,updated)
 VALUES (?1,?2,?3,?4,?5,?6,?7,'queued',?8,?8)",
                params![p, id, turn, seq, chosen, user.name, text, now],
            )?;
            db.execute(
                "UPDATE sessions SET count=?3,updated=?4 WHERE project=?1 AND id=?2",
                params![p, id, seq, now],
            )?;
            turn
        }
        ref action => {
            let id = match action {
                Command::SessionRename { id, .. }
                | Command::Pin { id, .. }
                | Command::Archive { id, .. }
                | Command::Pause { id, .. }
                | Command::Reset { id } => id,
                _ => unreachable!(),
            };
            check(uuid(id))?;
            db.query_row(
                "SELECT 1 FROM sessions WHERE project=?1 AND id=?2",
                params![p, id],
                |_| Ok(()),
            )?;
            if matches!(
                action,
                Command::Reset { .. } | Command::Archive { value: true, .. }
            ) {
                let active: bool = db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM turns WHERE project=?1 AND session=?2
                     AND status IN ('queued','running','cancelling'))",
                    params![p, id],
                    |r| r.get(0),
                )?;
                conflict_if(active)?;
            }
            match action {
                Command::SessionRename { title, .. } => {
                    check(valid(title, 240))?;
                    db.execute(
                        "UPDATE sessions SET title=?3 WHERE project=?1 AND id=?2",
                        params![p, id, title.trim()],
                    )?
                }
                Command::Pin { value, .. } => db.execute(
                    "UPDATE sessions SET pinned=?3 WHERE project=?1 AND id=?2",
                    params![p, id, value],
                )?,
                Command::Archive { value, .. } => db.execute(
                    "UPDATE sessions SET archived=?3 WHERE project=?1 AND id=?2",
                    params![p, id, value],
                )?,
                Command::Pause { value, .. } => db.execute(
                    "UPDATE sessions SET paused=?3 WHERE project=?1 AND id=?2",
                    params![p, id, value],
                )?,
                Command::Reset { .. } => db.execute(
                    "UPDATE members SET context=NULL,instance=NULL WHERE project=?1 AND session=?2",
                    params![p, id],
                )?,
                _ => unreachable!(),
            };
            touch(db, p, id, now)?;
            id.clone()
        }
    };
    db.execute(
        "INSERT INTO receipts VALUES (?1,?2,?3,?4,?5)",
        params![p, user.id, key, &digest[..], id],
    )?;
    Ok(json!({"id":id}))
}
