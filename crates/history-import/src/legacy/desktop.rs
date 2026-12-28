//! The Electron daemon at 2820a8a stores SessionDetail snapshots and a separate
//! journal. Neither the last editable profile nor the journal proves the engine.
use super::*;
use uuid::Uuid;

pub(crate) const MAX_TIME: i64 = 9_007_199_254_740_991;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Session {
    pub id: String,
    title: String,
    workspace_path: String,
    status: String,
    pub created_at: i64,
    pub updated_at: i64,
    queued_messages: Vec<IgnoredAny>,
    pub artifacts: Vec<IgnoredAny>,
    pub turns: Vec<Pair>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub project_id: Option<String>,
    // Ignored fields are never used to determine authorship, engine or scope.
    #[serde(rename = "profileId")]
    _profile: IgnoredAny,
    #[serde(rename = "model")]
    _model: IgnoredAny,
    #[serde(rename = "loopPlugin")]
    _adapter: IgnoredAny,
    #[serde(rename = "pinned")]
    _pinned: IgnoredAny,
    #[serde(rename = "archived")]
    _archived: IgnoredAny,
    #[serde(rename = "avatarColor")]
    _color: IgnoredAny,
    #[serde(rename = "avatarShape")]
    _shape: IgnoredAny,
    #[serde(rename = "queuePaused")]
    _paused: IgnoredAny,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Pair {
    pub id: String,
    session_id: String,
    status: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub user_message: String,
    pub assistant_message: String,
    error: Option<IgnoredAny>,
    pub attachments: Vec<IgnoredAny>,
    steps: Vec<Step>,
    changed_files: Vec<IgnoredAny>,
    #[serde(rename = "usage")]
    _usage: IgnoredAny,
}

// Never project the contents, parameters, tool responses or private reasoning.
#[derive(Deserialize)]
struct Step {
    id: String,
    kind: String,
    status: Option<String>,
    finished: Option<bool>,
}
impl Step {
    fn settled(&self) -> bool {
        matches!(
            (self.kind.as_str(), self.status.as_deref(), self.finished),
            ("reasoning" | "assistant_message", None, Some(true))
                | ("tool_call" | "file_diff", Some("completed"), None)
                | ("notice" | "plan", None, None)
                | ("input_request", Some("submitted" | "cancelled"), None)
                | (
                    "approval",
                    Some("approved_once" | "approved_always" | "denied" | "cancelled"),
                    None,
                )
        )
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    seq: i64,
    timestamp: i64,
    payload: Event,
}

#[derive(Deserialize)]
#[serde(
    deny_unknown_fields,
    tag = "event",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
enum Event {
    TurnStarted {
        session_id: String,
        turn_id: String,
        user_message: String,
        started_at: i64,
    },
    TurnCompleted {
        session_id: String,
        turn_id: String,
        assistant_message: String,
        ended_at: i64,
        status: String,
        error: Option<IgnoredAny>,
        #[serde(rename = "usage")]
        _usage: IgnoredAny,
    },
}

pub(crate) fn uuid(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|u| u.get_version_num() == 4 && u.to_string() == id)
}

pub(crate) fn standalone(db: &Connection, id: &str) -> Result<()> {
    // Check only the two relationship catalogs. No lookup of stored profiles,
    // remote access keys or directories. Missing catalogs mean empty lists.
    const UNBOUND: &str = "
        WITH refs(item, property) AS (
            SELECT a.value,'sessionId' FROM kv_state k, json_each(k.value) a
                WHERE k.key='space_agents'
            UNION ALL
            SELECT g.value,'masterSessionId' FROM kv_state k, json_each(k.value) g
                WHERE k.key='space_groups'
            UNION ALL
            SELECT m.value,'sessionId' FROM kv_state k, json_each(k.value) g,
                json_each(g.value,'$.messages') m WHERE k.key='space_groups'
        )
        SELECT
            (SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN
                ('workspaces','sessions','events','kv_state'))=4
            AND (SELECT count(*) FROM sessions WHERE id=?1)=1
            AND NOT EXISTS (SELECT 1 FROM kv_state k WHERE k.key IN ('space_agents','space_groups')
                AND json_type(k.value) IS NOT 'array')
            AND NOT EXISTS (SELECT 1 FROM kv_state k, json_each(k.value) g
                WHERE k.key='space_groups' AND (SELECT count(*) FROM json_each(g.value)
                    WHERE key='messages' AND type='array')!=1)
            AND NOT EXISTS (SELECT 1 FROM refs WHERE
                (SELECT count(*) FROM json_each(item) WHERE key=property)!=1 OR
                EXISTS (SELECT 1 FROM json_each(item) WHERE key=property
                    AND (type NOT IN ('text','null') OR value=?1)))";
    let ok: bool = db
        .query_row(UNBOUND, [id], |row| row.get(0))
        .map_err(|_| INVALID)?;
    require(ok, INVALID)
}

fn event(rows: &mut rusqlite::Rows<'_>, recorded: i64) -> Result<Event> {
    let row = rows.next().map_err(|_| INVALID)?.ok_or(INVALID)?;
    let at: i64 = row.get(0).map_err(|_| INVALID)?;
    let raw: String = row.get(1).map_err(|_| INVALID)?;
    let envelope: Envelope = parse(&raw)?;
    // Runtime counters restart at 1. Only SQLite's own seq orders the journal.
    require(
        (recorded..=MAX_TIME).contains(&at) && envelope.timestamp == at && envelope.seq > 0,
        INVALID,
    )?;
    Ok(envelope.payload)
}

fn check_pair(pair: &Pair, rows: &mut rusqlite::Rows<'_>) -> Result<()> {
    let Event::TurnStarted {
        session_id,
        turn_id,
        user_message,
        started_at,
    } = event(rows, pair.started_at)?
    else {
        return Err(INVALID);
    };
    require(
        session_id == pair.session_id
            && turn_id == pair.id
            && user_message == pair.user_message
            && started_at == pair.started_at,
        INVALID,
    )?;
    let Event::TurnCompleted {
        session_id,
        turn_id,
        assistant_message,
        ended_at,
        status,
        error,
        ..
    } = event(rows, pair.ended_at)?
    else {
        return Err(INVALID);
    };
    require(
        session_id == pair.session_id
            && turn_id == pair.id
            && assistant_message == pair.assistant_message
            && ended_at == pair.ended_at
            && status == "idle"
            && error.is_none(),
        INVALID,
    )
}

pub(crate) struct Verified {
    pub session: Session,
    pub identity: String,
    pub proof: String,
    pub omitted: usize,
}

// Shared evidence checks cover every recorded round, including those which
// the private library will exclude because they were routed from a group.
pub(crate) fn verified(db: &Connection, id: &str) -> Result<Verified> {
    require(uuid(id), INVALID)?;
    let (workspace, title, status, updated, raw): (String, String, String, i64, String) = db
        .query_one(
            "SELECT workspace_path,title,status,updated_at,payload FROM sessions WHERE id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|_| INVALID)?;
    let session: Session = parse(&raw)?;
    require(
        session.id == id
            && workspace == session.workspace_path
            && !workspace.is_empty()
            && title == session.title
            && status == session.status
            && status == "idle"
            && updated == session.updated_at
            && (1..=MAX_TIME).contains(&updated)
            && session.created_at > 0
            && session.queued_messages.is_empty()
            && (1..=1000).contains(&session.turns.len()),
        INVALID,
    )?;

    const JOURNAL:&str="SELECT timestamp,payload FROM events WHERE session_id=?1
       AND json_extract(payload,'$.payload.event') IN ('turn_started','turn_completed','session_deleted')
       ORDER BY seq LIMIT 2001";
    let mut stmt = db.prepare(JOURNAL).map_err(|_| INVALID)?;
    let mut rows = stmt.query([id]).map_err(|_| INVALID)?;
    let mut seen = HashSet::new();
    let mut previous = session.created_at;
    let mut omitted = 0;
    for pair in &session.turns {
        require(
            pair.session_id == id
                && uuid(&pair.id)
                && seen.insert(pair.id.clone())
                && pair.status == "idle"
                && pair.error.is_none()
                && previous <= pair.started_at
                && pair.started_at <= pair.ended_at
                && pair.ended_at <= updated,
            INVALID,
        )?;
        require(
            omitted + session.artifacts.len() + pair.steps.len() + pair.changed_files.len()
                <= 50_000,
            LIMIT,
        )?;
        let mut steps = HashSet::new();
        require(
            pair.steps
                .iter()
                .all(|s| !s.id.is_empty() && steps.insert(&s.id) && s.settled()),
            INVALID,
        )?;
        check_pair(pair, &mut rows)?;
        previous = pair.ended_at;
        omitted += pair.steps.len() + pair.changed_files.len();
    }
    require(rows.next().map_err(|_| INVALID)?.is_none(), INVALID)?;
    Ok(Verified {
        identity: digest(&[b"vibeone-desktop-v2-2820a8a", id.as_bytes()]),
        proof: digest(&[b"desktop-v2", raw.as_bytes()]),
        session,
        omitted,
    })
}

pub fn read(path: &Path, id: &str, engine: Option<String>) -> Result<Source> {
    require(uuid(id), INVALID)?;
    let db = database(path, false)?;
    standalone(&db, id)?;
    let Verified {
        session,
        identity,
        proof,
        omitted,
    } = verified(&db, id)?;
    let mut runs = Vec::new();
    let mut messages = Vec::new();
    for pair in session.turns {
        require(
            pair.attachments.is_empty() && !pair.user_message.contains("[来自 Agent 群组「"),
            INVALID,
        )?;
        require(
            plain(&pair.user_message, 32000) && plain(&pair.assistant_message, 128 << 10),
            LIMIT,
        )?;
        runs.push(Run {
            id: pair.id.clone(),
            status: "completed".into(),
            text: pair.user_message.clone(),
            created_at: Some(pair.started_at),
            started_at: Some(pair.started_at),
            finished_at: Some(pair.ended_at),
            files: Vec::new(),
            attachment_ids: Vec::new(),
            attachments: Vec::new(),
        });
        for (role, text) in [
            ("user", pair.user_message),
            ("assistant", pair.assistant_message),
        ] {
            messages.push(Message {
                order: messages.len() as i64 + 1,
                role: role.into(),
                text,
                run: pair.id.clone(),
            });
        }
    }
    no_sidecars(path)?;
    Ok(Source {
        identity,
        desktop_proof: Some(proof),
        revision: session.updated_at,
        engine: engine.unwrap_or_default(),
        messages,
        omitted: omitted + session.artifacts.len(),
        runs,
    })
}
