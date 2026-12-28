//! A bound old session may contain both direct questions and group dispatches.
//! Project and relationship fields select a scope only. No participant is trusted.
mod materials;
use super::*;
use legacy::desktop::{self, Session, Verified, uuid};
use rusqlite::OptionalExtension;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Binding {
    id: String,
    project_id: String,
    #[serde(deserialize_with = "Option::deserialize")]
    session_id: Option<String>,
    is_master: bool,
    #[serde(deserialize_with = "Option::deserialize")]
    team_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Group {
    #[serde(deserialize_with = "Option::deserialize")]
    master_session_id: Option<String>,
    messages: Vec<Link>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Link {
    #[serde(deserialize_with = "Option::deserialize")]
    session_id: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    turn_id: Option<String>,
}

fn catalog<T: DeserializeOwned>(db: &Connection, key: &str) -> Result<Vec<T>> {
    let raw: Option<String> = db
        .query_one("SELECT value FROM kv_state WHERE key=?1", [key], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|_| INVALID)?;
    match raw {
        None => Ok(Vec::new()),
        Some(value) => {
            require(value.len() <= 16 << 20, LIMIT)?;
            parse(&value)
        }
    }
}

fn binding(db: &Connection, session: &Session) -> Result<(String, HashSet<String>)> {
    let schema: bool = db
        .query_one(
            "SELECT (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN
         ('workspaces','sessions','events','kv_state'))=4",
            [],
            |r| r.get(0),
        )
        .map_err(|_| INVALID)?;
    require(schema, INVALID)?;
    let bindings = catalog::<Binding>(db, "space_agents")?;
    let mut selected = bindings
        .iter()
        .filter(|agent| agent.session_id.as_deref() == Some(&session.id));
    let agent = selected.next().ok_or(INVALID)?;
    require(
        selected.next().is_none()
            && bindings.iter().filter(|a| a.id == agent.id).count() == 1
            && session.project_id.as_ref() == Some(&agent.project_id)
            && group::safe_text(&agent.project_id, 256, false)
            && agent.team_id.is_none()
            && (uuid(&agent.id)
                || (agent.is_master && agent.id == format!("master-proj-{}", agent.project_id))),
        INVALID,
    )?;

    let turns: HashSet<_> = session.turns.iter().map(|turn| &turn.id).collect();
    let mut routed = HashSet::new();
    for group in catalog::<Group>(db, "space_groups")? {
        require(group.master_session_id.as_deref().is_none_or(uuid), INVALID)?;
        for link in group.messages {
            match (link.session_id, link.turn_id) {
                (None, None) => (),
                (Some(sid), Some(turn)) if uuid(&sid) && uuid(&turn) => {
                    if sid == session.id {
                        require(routed.insert(turn), INVALID)?;
                    } else {
                        require(!turns.contains(&turn), INVALID)?;
                    }
                }
                _ => return Err(INVALID),
            }
        }
    }
    Ok((agent.id.clone(), routed))
}

impl Entry {
    fn message(
        kind: &str,
        timestamp: i64,
        sender: &str,
        sender_index: usize,
        text: String,
    ) -> Self {
        Self {
            kind: kind.into(),
            timestamp,
            sender: sender.into(),
            sender_index,
            bytes: text.len(),
            text,
        }
    }
}

pub(super) fn read(db: &Connection, id: &str, title: String, bound: bool) -> Result<Document> {
    let Verified {
        session,
        identity,
        proof,
        mut omitted,
    } = desktop::verified(db, id)?;
    let (scope, mut routed) = if bound {
        binding(db, &session)?
    } else {
        desktop::standalone(db, id)?;
        (String::new(), HashSet::new())
    };
    for pair in &session.turns {
        if pair.user_message.contains("[来自 Agent 群组「") {
            require(bound, INVALID)?;
            routed.insert(pair.id.clone());
        }
    }
    let mut saved = materials::review(db, &session, &proof, &routed, bound)?;
    omitted += saved.omitted;
    let mut entries = Vec::new();
    for pair in session.turns {
        if routed.contains(&pair.id) {
            omitted += 2 + pair.attachments.len();
            continue;
        }
        let attachments = saved.attachments.remove(&pair.id).unwrap_or_default();
        require(attachments.len() == pair.attachments.len(), INVALID)?;
        require(
            group::safe_text(&pair.assistant_message, 128 << 10, true),
            LIMIT,
        )?;
        if !pair.user_message.is_empty() || attachments.is_empty() {
            require(group::safe_text(&pair.user_message, 32000, true), LIMIT)?;
            entries.push(Entry::message(
                "user",
                pair.started_at,
                "旧版用户",
                1,
                pair.user_message,
            ));
        }
        entries.extend(attachments);
        entries.push(Entry::message(
            "agent",
            pair.ended_at,
            "旧版助手",
            2,
            pair.assistant_message,
        ));
    }
    require(!entries.is_empty(), INVALID)?;
    entries.extend(saved.artifacts);
    Ok(Document {
        kind: "conversation",
        title,
        updated: session.updated_at,
        source_hash: identity,
        proof: digest(&[b"private-session", scope.as_bytes(), proof.as_bytes()]),
        omitted,
        entries,
    })
}
