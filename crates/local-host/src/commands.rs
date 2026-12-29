pub mod decisions;
mod dispatch;
pub mod images;
mod retention;
use crate::{
    config::{Role, User, hash},
    error::{Error, Result, check, conflict_if, decode},
    store::touch,
};
use dispatch::Submission;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewAgent {
    name: String,
    role: String,
    engine: String,
}
impl NewAgent {
    fn valid(&self) -> bool {
        valid(&self.name, 64)
            && valid(&self.role, 2048)
            && matches!(self.engine.as_str(), "codex" | "claude")
    }
    fn insert(&self, db: &Connection, project: &str) -> Result<String> {
        let id = new_id();
        db.execute(
            "INSERT INTO agents VALUES (?1,?2,?3,?4,?5)",
            params![project, id, self.name.trim(), self.role.trim(), self.engine],
        )?;
        Ok(id)
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", deny_unknown_fields, rename_all_fields = "camelCase")]
enum Command {
    #[serde(rename = "record.save")]
    RecordSave(crate::records::Save),
    #[serde(rename = "agent.create")]
    AgentCreate(NewAgent),
    #[serde(rename = "team.create")]
    TeamCreate {
        title: String,
        members: Vec<NewAgent>,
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
    #[serde(rename = "session.members")]
    Members {
        id: String,
        previous: Vec<String>,
        agent_ids: Vec<String>,
    },
    #[serde(rename = "session.order")]
    Order {
        id: String,
        previous: Vec<String>,
        turn_ids: Vec<String>,
    },
    #[serde(rename = "session.clear")]
    Clear { id: String, turn_count: i32 },
    #[serde(rename = "session.rename")]
    SessionRename { id: String, title: String },
    #[serde(rename = "session.pin")]
    Pin { id: String, value: bool },
    #[serde(rename = "session.pause")]
    Pause { id: String, value: bool },
    #[serde(rename = "session.archive")]
    Archive { id: String, value: bool },
    #[serde(rename = "session.delete")]
    Delete {
        id: String,
        title: String,
        updated_at: i64,
        turn_count: i32,
    },
    #[serde(rename = "session.reset")]
    Reset { id: String },
    #[serde(rename = "turn.send")]
    Send {
        id: String,
        text: String,
        agent_id: Option<String>,
    },
    #[serde(rename = "turn.dispatch")]
    Dispatch {
        effort: Option<String>,
        images: Option<Vec<String>>,
        id: String,
        text: String,
        agent_ids: Vec<String>,
    },
    #[serde(rename = "turn.respond")]
    Respond {
        id: String,
        request_id: String,
        allow: bool,
        answers: Option<Vec<decisions::Answer>>,
    },
    #[serde(rename = "turn.revise")]
    Revise {
        id: String,
        previous: String,
        text: String,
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
fn valid_members(ids: &[String]) -> bool {
    (1..=8).contains(&ids.len())
        && ids
            .iter()
            .enumerate()
            .all(|(i, id)| agent(id) && !ids[..i].contains(id))
}

fn new_session(
    db: &Connection,
    project: &str,
    title: &str,
    agents: &[String],
    now: i64,
) -> Result<String> {
    let id = new_id();
    db.execute(
        "INSERT INTO sessions(project,id,title,updated) VALUES(?1,?2,?3,?4)",
        params![project, id, title.trim(), now],
    )?;
    write_members(db, project, &id, agents)?;
    Ok(id)
}

fn write_members(db: &Connection, project: &str, session: &str, ids: &[String]) -> Result<()> {
    let mut put = db.prepare_cached(
        "INSERT INTO members(project,session,agent,position) VALUES(?1,?2,?3,?4)
         ON CONFLICT(project,session,agent) DO UPDATE SET position=excluded.position",
    )?;
    for (position, id) in ids.iter().enumerate() {
        put.execute(params![project, session, id, position as i64])?;
    }
    Ok(())
}

fn change_members(
    db: &Connection,
    project: &str,
    session: &str,
    previous: &[String],
    ids: &[String],
    now: i64,
) -> Result<()> {
    check(uuid(session) && valid_members(previous) && valid_members(ids))?;
    let archived = db.query_row(
        "SELECT archived FROM sessions WHERE project=?1 AND id=?2",
        params![project, session],
        |r| r.get(0),
    )?;
    conflict_if(archived)?;
    require_idle(db, project, session)?;
    let mut query = db.prepare_cached(
        "SELECT agent FROM members WHERE project=?1 AND session=?2 ORDER BY position",
    )?;
    let current = query
        .query_map(params![project, session], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    conflict_if(previous != current)?;
    if previous == ids {
        return Ok(());
    }

    // Keep each row's node binding and context while swapping positions. Move
    // existing positions outside 0..7 first to preserve the unique constraint.
    db.execute(
        "UPDATE members SET position=position+8 WHERE project=?1 AND session=?2",
        params![project, session],
    )?;
    write_members(db, project, session, ids)?;
    // The non-cascading turns FK protects all history, including cancellations.
    // A missing project agent or referenced removal rolls back the whole command.
    db.execute(
        "DELETE FROM members WHERE project=?1 AND session=?2 AND position>=8",
        params![project, session],
    )?;
    touch(db, project, session, now)
}

fn require_idle(db: &Connection, project: &str, session: &str) -> Result<()> {
    // Use the two partial indexes even when the transcript is very long.
    let busy = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM turns INDEXED BY heads
            WHERE project=?1 AND session=?2 AND status='queued')
         OR EXISTS(SELECT 1 FROM turns INDEXED BY single_lease
            WHERE project=?1 AND session=?2 AND lease IS NOT NULL)",
        params![project, session],
        |r| r.get(0),
    )?;
    conflict_if(busy)
}

fn new_id() -> String {
    Uuid::new_v4().to_string()
}

pub struct Scope<'a> {
    pub admission: crate::desktop::Admission,
    pub same_origin: bool,
    pub project: &'a str,
    pub user: &'a User,
    pub role: Role,
}
pub fn apply(db: &Connection, scope: Scope<'_>, key: &str, raw: &[u8], now: i64) -> Result<Value> {
    let Scope {
        admission,
        same_origin,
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
    if matches!(cmd, Command::Delete { .. }) && !same_origin {
        return Err(Error::Forbidden);
    }
    if matches!(
        cmd,
        Command::AgentCreate(_)
            | Command::Delete { .. }
            | Command::TeamCreate { .. }
            | Command::AgentEdit { .. }
            | Command::AgentRemove { .. }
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
        Command::RecordSave(record) => record.save(db, p, now)?,
        Command::Delete {
            id,
            title,
            updated_at,
            turn_count,
        } => {
            retention::delete(db, p, &id, &title, updated_at, turn_count)?;
            id
        }
        Command::AgentCreate(member) => {
            check(member.valid())?;
            member.insert(db, p)?
        }
        Command::TeamCreate { title, members } => {
            check(
                valid(&title, 240)
                    && (2..=8).contains(&members.len())
                    && members.iter().all(NewAgent::valid),
            )?;
            let ids = members
                .iter()
                .map(|member| member.insert(db, p))
                .collect::<Result<Vec<_>>>()?;
            new_session(db, p, &title, &ids, now)?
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
            check(valid(&title, 240) && valid_members(&agent_ids))?;
            new_session(db, p, &title, &agent_ids, now)?
        }
        Command::Members {
            id,
            previous,
            agent_ids,
        } => {
            change_members(db, p, &id, &previous, &agent_ids, now)?;
            id
        }
        Command::Order {
            id,
            previous,
            turn_ids,
        } => {
            dispatch::order(db, p, &id, &previous, &turn_ids, now)?;
            id
        }
        Command::Clear { id, turn_count } => {
            check(uuid(&id) && turn_count >= 0)?;
            let (archived, count): (bool, i64) = db.query_row(
                "SELECT archived,count FROM sessions WHERE project=?1 AND id=?2",
                params![p, id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            conflict_if(archived || count != i64::from(turn_count))?;
            if db.execute(
                "UPDATE turns INDEXED BY heads SET status='cancelled',updated=?3
                 WHERE project=?1 AND session=?2 AND status='queued'",
                params![p, id, now],
            )? > 0
            {
                touch(db, p, &id, now)?;
            }
            id
        }
        Command::Respond {
            id,
            request_id,
            allow,
            answers,
        } => decisions::Reply {
            turn: id,
            request_id,
            allow,
            answers,
        }
        .commit(db, p, &user.id, now)?,
        Command::Revise { id, previous, text } => {
            dispatch::revise(db, p, user, &id, &previous, &text, now)?;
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
                    decisions::retire(db, p, &id, now)?;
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
            Submission::single(id, text, agent_id).queue(db, p, user, now, admission)?
        }
        Command::Dispatch {
            images,
            effort,
            id,
            text,
            agent_ids,
        } => {
            check(valid_members(&agent_ids))?;
            Submission {
                id,
                text,
                agents: agent_ids,
                images,
                effort,
            }
            .queue(db, p, user, now, admission)?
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
                require_idle(db, p, id)?;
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
            // A restore and re-archive can happen within the same millisecond.
            // Invalidate any confirmation against the earlier archive.
            db.execute(
                "UPDATE sessions SET updated=max(?3,updated+1) WHERE project=?1 AND id=?2",
                params![p, id, now],
            )?;
            id.clone()
        }
    };
    db.execute(
        "INSERT INTO receipts VALUES (?1,?2,?3,?4,?5)",
        params![p, user.id, key, &digest[..], id],
    )?;
    Ok(json!({"id":id}))
}
