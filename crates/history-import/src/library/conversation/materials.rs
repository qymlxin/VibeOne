//! The daemon wrote SessionDetail with the same serializer to two records.
//! Require exact agreement with its last update after the final completed turn.
use super::*;
use serde::de::IgnoredAny;
use serde_json::value::RawValue;
use std::collections::HashMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope<'a> {
    seq: u64,
    timestamp: i64,
    #[serde(borrow)]
    payload: Update<'a>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update<'a> {
    event: String,
    #[serde(borrow)]
    session: &'a RawValue,
}

#[derive(Deserialize)]
struct Projection {
    turns: Vec<Turn>,
    artifacts: Vec<Artifact>,
}

#[derive(Deserialize)]
struct Turn {
    id: String,
    attachments: Vec<Attachment>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Attachment {
    id: String,
    name: String,
    kind: String,
    size: u64,
    #[serde(rename = "mimeType")]
    _mime: IgnoredAny,
    #[serde(rename = "previewText")]
    _preview: Option<IgnoredAny>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Artifact {
    id: String,
    session_id: String,
    turn_id: Option<String>,
    title: String,
    content: String,
    created_at: i64,
    #[serde(rename = "path")]
    _path: Option<IgnoredAny>,
    #[serde(rename = "language")]
    _language: IgnoredAny,
}

fn projection(db: &Connection, session: &Session, proof: &str) -> Result<Projection> {
    let (timestamp, raw): (i64, String) = db
        .query_one(
            "SELECT timestamp,payload FROM events WHERE session_id=?1
         AND seq>(SELECT max(seq) FROM events WHERE session_id=?1
             AND json_extract(payload,'$.payload.event')='turn_completed')
         AND json_extract(payload,'$.payload.event')='session_updated'
         ORDER BY seq DESC LIMIT 1",
            [&session.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| INVALID)?;
    let event: Envelope = serde_json::from_str(&raw).map_err(|_| INVALID)?;
    let snapshot = event.payload.session.get();
    require(
        event.seq > 0
            && timestamp == event.timestamp
            && (session.updated_at..=desktop::MAX_TIME).contains(&timestamp)
            && event.payload.event == "session_updated"
            && digest(&[b"desktop-v2", snapshot.as_bytes()]) == proof,
        INVALID,
    )?;
    parse(snapshot)
}

// Labels are display text only. Never resolve a supplied path or open a file.
fn label(value: &str) -> Result<&str> {
    let name = value.rsplit(['/', '\\']).next().ok_or(INVALID)?;
    require(
        group::safe_text(name, 256, false)
            && !matches!(name.trim(), "." | "..")
            && !name.contains(':'),
        LIMIT,
    )?;
    Ok(name)
}

#[derive(Default)]
pub(super) struct Reviewed {
    pub attachments: HashMap<String, Vec<Entry>>,
    pub artifacts: Vec<Entry>,
    pub omitted: usize,
}

pub(super) fn review(
    db: &Connection,
    session: &Session,
    proof: &str,
    routed: &HashSet<String>,
    bound: bool,
) -> Result<Reviewed> {
    let mut out = Reviewed::default();
    let count = session.artifacts.len()
        + session
            .turns
            .iter()
            .map(|pair| pair.attachments.len())
            .sum::<usize>();
    if count == 0 {
        return Ok(out);
    }
    require(count <= 5000, LIMIT)?;
    let material = projection(db, session, proof)?;
    let turns: HashMap<_, _> = session
        .turns
        .iter()
        .map(|pair| (&pair.id, pair.started_at))
        .collect();
    for turn in material.turns {
        if routed.contains(&turn.id) || turn.attachments.is_empty() {
            continue;
        }
        let mut names = HashSet::new();
        let mut entries = Vec::new();
        for attachment in turn.attachments {
            require(
                uuid(&attachment.id)
                    && names.insert(attachment.id)
                    && matches!(attachment.kind.as_str(), "text" | "image" | "resource")
                    && attachment.size <= 4 << 20,
                INVALID,
            )?;
            entries.push(Entry {
                kind: "attachment".into(),
                timestamp: *turns.get(&turn.id).ok_or(INVALID)?,
                sender: label(&attachment.name)?.to_owned(),
                sender_index: 0,
                text: String::new(),
                bytes: attachment.size as usize,
            });
        }
        out.attachments.insert(turn.id, entries);
    }
    let mut ids = HashSet::new();
    for item in material.artifacts {
        require(
            item.session_id == session.id && uuid(&item.id) && ids.insert(item.id),
            INVALID,
        )?;
        let earliest = match &item.turn_id {
            Some(turn) if routed.contains(turn) => {
                out.omitted += 1;
                continue;
            }
            Some(turn) => *turns.get(turn).ok_or(INVALID)?,
            None if bound => {
                out.omitted += 1;
                continue;
            }
            None => session.created_at,
        };
        require(
            (earliest..=session.updated_at).contains(&item.created_at),
            INVALID,
        )?;
        require(group::safe_text(&item.content, 128 << 10, true), LIMIT)?;
        out.artifacts.push(Entry::message(
            "artifact",
            item.created_at,
            label(&item.title)?,
            0,
            item.content,
        ));
    }
    Ok(out)
}
