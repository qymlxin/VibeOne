//! The v2 daemon stored visible group messages separately from the sessions
//! it dispatched to. Do not join those sessions or create executable turns.
use super::*;
use legacy::desktop::{MAX_TIME, uuid};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

const BAD_GROUP: &str = "无法核对桌面 v2 群组快照和消息事件，未导出。";
const UNSAFE: &str = "群聊过大或可能包含敏感内容，未导出。";
const FORMAT: &str = "io.vibeone.group-transcript.v1";
const MAX_MESSAGES: usize = 5000;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Group {
    id: String,
    project_id: String,
    name: String,
    member_agent_ids: Vec<String>,
    owner_agent_id: Option<String>,
    master_agent_id: Option<String>,
    master_session_id: Option<String>,
    updated_at: i64,
    messages: Vec<Message>,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Message {
    id: String,
    sender_kind: String,
    sender_id: String,
    sender_name: String,
    avatar_color: String,
    content: String,
    timestamp: i64,
    // The producer writes explicit nulls for user messages. Keep missing
    // fields distinct from null, even when comparing the two records.
    #[serde(deserialize_with = "Option::deserialize")]
    session_id: Option<String>,
    #[serde(deserialize_with = "Option::deserialize")]
    turn_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    seq: u64,
    timestamp: i64,
    payload: Added,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Added {
    event: String,
    group_id: String,
    message: Message,
}

// Only these fields can leave the backup. In particular, a legacy leader ID
// may contain the project ID and must never be used as an output label.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Visible {
    pub timestamp: i64,
    pub sender_kind: String,
    pub sender_name: String,
    pub sender_index: usize,
    pub content: String,
}

pub struct Transcript {
    pub updated: i64,
    pub proof: String,
    pub senders: usize,
    pub messages: Vec<Visible>,
}

fn valid_id(id: &str) -> bool {
    !id.trim().is_empty() && id.len() <= 256 && !id.contains(char::is_control)
}

pub fn safe_text(value: &str, max: usize, multiline: bool) -> bool {
    legacy::plain(value, max)
        && !value.chars().any(|c| {
            (c.is_control() && !(multiline && matches!(c, '\n' | '\r' | '\t')))
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

fn snapshots(db: &Connection, ids: &[&str], keys: &str) -> Result<Vec<(Group, String)>> {
    let ok: bool = db
        .query_one(
            "SELECT (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN
            ('workspaces','sessions','events','kv_state'))=4
         AND typeof(value)='text' AND length(CAST(value AS BLOB))<=16777216
         AND json_valid(value) AND json_type(value)='array'
         FROM kv_state WHERE key='space_groups'",
            [],
            |r| r.get(0),
        )
        .map_err(|_| BAD_GROUP)?;
    require(ok, BAD_GROUP)?;
    // Inspect all id fields, including duplicates, before decoding a
    // selected object. The strict decoder rejects duplicate JSON keys.
    let mut stmt = db
        .prepare(
            "SELECT g.value, json_array_length(g.value,'$.messages')
         FROM kv_state k, json_each(k.value) g WHERE k.key='space_groups'
         AND g.type='object' AND EXISTS(SELECT 1 FROM json_each(g.value)
             WHERE key='id' AND value IN (SELECT value FROM json_each(?1))) LIMIT ?2",
        )
        .map_err(|_| BAD_GROUP)?;
    let rows = stmt
        .query_map(rusqlite::params![keys, ids.len() as i64 + 1], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })
        .map_err(|_| BAD_GROUP)?;
    let mut remaining: HashSet<_> = ids.iter().copied().collect();
    let mut selected = Vec::with_capacity(ids.len());
    let mut total = 0;
    for row in rows {
        let (raw, count) = row.map_err(|_| BAD_GROUP)?;
        let count = usize::try_from(count).map_err(|_| BAD_GROUP)?;
        require(count > 0, BAD_GROUP)?;
        require(count <= MAX_MESSAGES, UNSAFE)?;
        total += count;
        require(total <= MAX_ARCHIVE_ENTRIES, LIMIT)?;
        let group: Group = parse(&raw).map_err(|_| BAD_GROUP)?;
        require(remaining.remove(group.id.as_str()), BAD_GROUP)?;
        validate_group(&group, count)?;
        selected.push((group, digest(&[FORMAT.as_bytes(), raw.as_bytes()])));
    }
    require(remaining.is_empty(), BAD_GROUP)?;
    Ok(selected)
}

fn validate_group(group: &Group, count: usize) -> Result<()> {
    let mut members = HashSet::new();
    require(
        valid_id(&group.project_id)
            && !group.name.trim().is_empty()
            && group
                .member_agent_ids
                .iter()
                .all(|v| valid_id(v) && members.insert(v))
            && group.owner_agent_id.as_deref().is_none_or(valid_id)
            && group.master_agent_id.as_deref().is_none_or(valid_id)
            && group.master_session_id.as_deref().is_none_or(uuid)
            && (1..=MAX_TIME).contains(&group.updated_at)
            && group.messages.len() == count
            && group
                .messages
                .iter()
                .all(|m| m.timestamp <= group.updated_at),
        BAD_GROUP,
    )
}

fn index_messages(group: &Group) -> Result<HashMap<&str, &Message>> {
    let mut pending = HashMap::with_capacity(group.messages.len());
    let mut turns = HashSet::new();
    for m in &group.messages {
        require(
            uuid(&m.id)
                && pending.insert(m.id.as_str(), m).is_none()
                && (1..=MAX_TIME).contains(&m.timestamp),
            BAD_GROUP,
        )?;
        let limit = match (
            m.sender_kind.as_str(),
            m.session_id.as_deref(),
            m.turn_id.as_deref(),
        ) {
            ("user", None, None) if m.sender_id == "user" => 32000,
            ("agent", Some(session), Some(turn))
                if uuid(session)
                    && uuid(turn)
                    && turns.insert(turn)
                    && valid_id(&m.sender_id)
                    && m.sender_id != "user" =>
            {
                128 << 10
            }
            _ => return Err(BAD_GROUP),
        };
        require(
            safe_text(&m.sender_name, 256, false) && safe_text(&m.content, limit, true),
            UNSAFE,
        )?;
    }
    Ok(pending)
}

fn verify(db: &Connection, groups: &[(Group, String)], keys: &str) -> Result<()> {
    let mut pending = HashMap::new();
    let mut messages = 0;
    for (group, _) in groups {
        messages += group.messages.len();
        pending.insert(group.id.as_str(), index_messages(group)?);
    }
    // Each save and event append was a separate await. Match by message UUID
    // instead of timestamp or journal order. The daemon's seq can restart.
    let mut stmt = db
        .prepare(
            "SELECT timestamp,session_id IS NULL,payload FROM events
        WHERE json_extract(payload,'$.payload.event')='group_message_added'
        AND json_extract(payload,'$.payload.groupId') IN (SELECT value FROM json_each(?1)) LIMIT ?2",
        )
        .map_err(|_| BAD_GROUP)?;
    let rows = stmt
        .query_map(rusqlite::params![keys, messages as i64 + 1], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, bool>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|_| BAD_GROUP)?;
    for row in rows {
        let (at, global, raw) = row.map_err(|_| BAD_GROUP)?;
        let event: Envelope = parse(&raw).map_err(|_| BAD_GROUP)?;
        let m = &event.payload.message;
        require(
            global
                && event.seq > 0
                && at == event.timestamp
                && (m.timestamp..=MAX_TIME).contains(&at)
                && event.payload.event == "group_message_added"
                && pending
                    .get_mut(event.payload.group_id.as_str())
                    .and_then(|messages| messages.remove(m.id.as_str()))
                    == Some(m),
            BAD_GROUP,
        )?;
    }
    require(pending.values().all(HashMap::is_empty), BAD_GROUP)
}

pub fn transcripts(db: &Connection, ids: &[&str]) -> Result<HashMap<String, Transcript>> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    require(ids.iter().all(|id| uuid(id)), USAGE)?;
    let keys = serde_json::to_string(ids).map_err(|_| BAD_GROUP)?;
    let groups = snapshots(db, ids, &keys)?;
    verify(db, &groups, &keys)?;
    Ok(groups
        .into_iter()
        .map(|(group, proof)| visible(group, proof))
        .collect())
}

fn visible(group: Group, proof: String) -> (String, Transcript) {
    let mut senders = HashMap::new();
    let mut messages = Vec::with_capacity(group.messages.len());
    for m in group.messages {
        let next = senders.len() + 1;
        messages.push(Visible {
            timestamp: m.timestamp,
            sender_kind: m.sender_kind,
            sender_name: m.sender_name,
            sender_index: *senders.entry(m.sender_id).or_insert(next),
            content: m.content,
        });
    }
    (
        group.id,
        Transcript {
            updated: group.updated_at,
            proof,
            senders: senders.len(),
            messages,
        },
    )
}

pub fn run(args: impl IntoIterator<Item = String>) -> Result<Value> {
    // This command promises private Unix creation permissions.
    require(cfg!(unix), FILE)?;
    let (mut flags, confirmation) = arguments(args)?;
    let backup = selected(&flags.remove("--backup").ok_or(USAGE)?)?;
    let id = flags.remove("--group").ok_or(USAGE)?;
    let path = export_path(&flags.remove("--export").ok_or(USAGE)?)?;
    require(flags.is_empty() && uuid(&id), USAGE)?;
    require(
        fs::metadata(&backup).map_err(|_| FILE)?.len() <= 512 << 20,
        UNSAFE,
    )?;
    let db = database(&backup, false)?;
    let Transcript {
        proof,
        senders,
        messages,
        ..
    } = transcripts(&db, &[&id])?.remove(&id).ok_or(BAD_GROUP)?;
    no_sidecars(&backup)?;
    let bytes = serde_json::to_vec_pretty(&json!({
        "format":FORMAT,"senderIdentityVerified":false,"messages":messages
    }))
    .map_err(|_| BAD_GROUP)?;
    let fingerprint = digest(&[
        FORMAT.as_bytes(),
        proof.as_bytes(),
        path.as_os_str().as_encoded_bytes(),
        &bytes,
    ]);
    if let Some(confirm) = &confirmation {
        require(confirm == &fingerprint, CONFIRM)?;
        write_private(&path, &bytes)?;
    }
    Ok(
        json!({"mode":"export-group","source":"desktop-v2","messages":messages.len(),
        "senders":senders,"applied":confirmation.is_some(),
        "confirmation":fingerprint,"fileSha256":hex(&Sha256::digest(&bytes))}),
    )
}
