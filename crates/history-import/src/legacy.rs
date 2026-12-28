//! Read only the 2820a8a session projection and indexed history. No event
//! reconstruction, account lookup, hidden thought, tool body or attachment.
pub mod desktop;
use super::*;
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    id: String,
    provider: String,
    status: String,
    history_sequence: usize,
    runs: Vec<Run>,
    #[serde(default)]
    queue: Vec<IgnoredAny>,
    #[serde(default)]
    approvals: Vec<IgnoredAny>,
    #[serde(default)]
    inputs: Vec<IgnoredAny>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Run {
    id: String,
    status: String,
    #[serde(default)]
    text: String,
    created_at: Option<i64>,
    started_at: Option<i64>,
    finished_at: Option<i64>,
    #[serde(default)]
    files: Vec<IgnoredAny>,
    #[serde(default)]
    attachment_ids: Vec<IgnoredAny>,
    #[serde(default)]
    attachments: Vec<IgnoredAny>,
}
#[derive(Deserialize)]
struct State {
    complete: bool,
    #[serde(default)]
    warnings: Vec<IgnoredAny>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    id: String,
    role: String,
    run_id: String,
    history_order: i64,
    history_revision: i64,
    text: String,
    #[serde(default)]
    pending: bool,
    #[serde(default)]
    reconstructed_from_run: bool,
    #[serde(default)]
    attachments: Vec<IgnoredAny>,
    delivery: Option<String>,
}
#[derive(Serialize)]
pub struct Message {
    order: i64,
    role: String,
    text: String,
    #[serde(skip)]
    run: String,
}
#[derive(Serialize)]
pub struct Turn<'a> {
    pub prompt: &'a str,
    pub answer: &'a str,
    pub state: &'static str,
    pub created: i64,
    pub finished: i64,
}
pub struct Source {
    pub identity: String,
    pub desktop_proof: Option<String>,
    pub revision: i64,
    pub engine: String,
    pub messages: Vec<Message>,
    pub omitted: usize,
    runs: Vec<Run>,
}

pub fn plain(value: &str, limit: usize) -> bool {
    if value.trim().is_empty() || value.len() > limit || value.contains('\0') {
        return false;
    }
    // An extra stop for common accidental pastes. The operator still reviews all text.
    let text = value.to_ascii_lowercase();
    ![
        "-----begin ",
        "bearer ",
        "chat_owner=",
        "chat_node=",
        "aws_secret_access_key=",
        "sk-svcacct-",
        "openai_api_key=",
        "anthropic_api_key=",
        "github_pat_",
        "access_token",
        "refresh_token",
        "accesstoken",
        "refreshtoken",
        "client_secret",
        "clientsecret",
        "claude_code_oauth_token",
        "anthropic_auth_token",
        "sk-ant-",
        "sk-proj-",
        "ghp_",
    ]
    .iter()
    .any(|marker| text.contains(marker))
}

pub fn read(path: &Path, id: &str) -> Result<Source> {
    let db = database(path, false)?;
    // Group roots and their hidden per-agent child sessions have different
    // authorship semantics. No visible text from them is eligible.
    let excluded: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM attachments WHERE session_id=?1)
    OR EXISTS(SELECT 1 FROM catalog WHERE kind='space-thread' AND
       (id=?1 OR json_extract(value,'$.id')=?1 OR EXISTS(
         SELECT 1 FROM json_each(catalog.value,'$.bindings') WHERE value=?1)))",
            [id],
            |r| r.get(0),
        )
        .map_err(|_| INVALID)?;
    require(!excluded, INVALID)?;
    let (revision,snapshot,state):(i64,String,String)=db.query_row(
 "SELECT s.revision,s.snapshot,h.state FROM sessions s JOIN conversation_history_state h ON h.session_id=s.id
  WHERE s.id=?1 AND s.workspace_path=json_extract(s.snapshot,'$.workspace')",
 [id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(|_|INVALID)?;
    let view: Snapshot = parse(&snapshot)?;
    let state: State = parse(&state)?;
    require(
        state.complete
            && state.warnings.is_empty()
            && view.id == id
            && revision > 0
            && (1..=50_000).contains(&view.history_sequence)
            && view.queue.is_empty()
            && view.approvals.is_empty()
            && view.inputs.is_empty()
            && matches!(
                view.status.as_str(),
                "idle" | "interrupted" | "disconnected" | "error" | "cancelled" | "failed"
            ),
        INVALID,
    )?;
    require(
        view.runs.len() <= 1000
            && view.runs.iter().all(|r| {
                r.attachments.is_empty()
                    && r.files.is_empty()
                    && r.attachment_ids.is_empty()
                    && matches!(
                        r.status.as_str(),
                        "completed" | "failed" | "cancelled" | "interrupted"
                    )
            }),
        INVALID,
    )?;

    let mut statement = db
        .prepare(
            "SELECT history_order,history_revision,kind,record_id,role,run_id,pending,
     CASE WHEN kind='message' AND role IN ('user','assistant') THEN snapshot END
  FROM conversation_records WHERE session_id=?1 ORDER BY history_order LIMIT 50001",
        )
        .map_err(|_| INVALID)?;
    let mut rows = statement.query([id]).map_err(|_| INVALID)?;
    let mut messages = Vec::new();
    let mut seen = HashSet::new();
    let (mut total, mut bytes) = (0, 0);
    while let Some(row) = rows.next().map_err(|_| INVALID)? {
        total += 1;
        let order: i64 = row.get(0).map_err(|_| INVALID)?;
        let rev: i64 = row.get(1).map_err(|_| INVALID)?;
        let kind: String = row.get(2).map_err(|_| INVALID)?;
        let role: String = row.get(4).map_err(|_| INVALID)?;
        let pending: i64 = row.get(6).map_err(|_| INVALID)?;
        require(
            order == total as i64 && rev > 0 && rev <= revision && pending == 0,
            INVALID,
        )?;
        if kind == "tool" || kind == "message" && role == "thought" {
            continue;
        }
        require(
            kind == "message" && matches!(role.as_str(), "user" | "assistant"),
            INVALID,
        )?;
        let record_id: String = row.get(3).map_err(|_| INVALID)?;
        let run: String = row.get(5).map_err(|_| INVALID)?;
        let raw: String = row.get(7).map_err(|_| INVALID)?;
        let record: Record = parse(&raw)?;
        require(
            record.history_order == order
                && record.history_revision == rev
                && record.id == record_id
                && !record.id.trim().is_empty()
                && record.id.len() <= 512
                && seen.insert((role.clone(), record_id))
                && record.role == role
                && record.run_id == run
                && !run.trim().is_empty()
                && run.len() <= 128
                && !record.pending
                && !record.reconstructed_from_run
                && record.attachments.is_empty()
                && matches!(record.delivery.as_deref(), None | Some("accepted")),
            INVALID,
        )?;
        bytes += record.text.len();
        require(
            bytes <= 32 << 20
                && plain(&record.text, if role == "user" { 32000 } else { 128 << 10 }),
            LIMIT,
        )?;
        messages.push(Message {
            order,
            role,
            text: record.text,
            run,
        });
    }
    require(
        total == view.history_sequence && !messages.is_empty(),
        INVALID,
    )?;
    no_sidecars(path)?;
    Ok(Source {
        desktop_proof: None,
        identity: digest(&[b"vibeone-2820a8a", id.as_bytes()]),
        revision,
        engine: view.provider,
        omitted: total - messages.len(),
        messages,
        runs: view.runs,
    })
}

impl Source {
    // The receipt remains stable across backup copies. A v2 confirmation also
    // covers the selected snapshot, including the original IDs and chronology.
    pub fn confirmation_source(&self) -> &[u8] {
        self.desktop_proof
            .as_ref()
            .unwrap_or(&self.identity)
            .as_bytes()
    }

    pub fn pairs(&self) -> Result<Vec<Turn<'_>>> {
        require(
            matches!(self.engine.as_str(), "codex" | "claude")
                && self.runs.len() * 2 == self.messages.len(),
            PAIRS,
        )?;
        let mut seen = HashSet::new();
        let mut result = Vec::new();
        for (run, pair) in self.runs.iter().zip(self.messages.chunks_exact(2)) {
            let (user, assistant) = (&pair[0], &pair[1]);
            let created = run.created_at.ok_or(PAIRS)?;
            let started = run.started_at.ok_or(PAIRS)?;
            let finished = run.finished_at.ok_or(PAIRS)?;
            require(
                user.role == "user"
                    && assistant.role == "assistant"
                    && user.run == run.id
                    && assistant.run == run.id
                    && seen.insert(&run.id)
                    && run.text == user.text
                    && created > 0
                    && created <= started
                    && started <= finished
                    && finished <= 9_007_199_254_740_991,
                PAIRS,
            )?;
            let state = match run.status.as_str() {
                "completed" => "succeeded",
                "cancelled" => "cancelled",
                "failed" => "failed",
                "interrupted" => "interrupted",
                _ => return Err(PAIRS),
            };
            result.push(Turn {
                prompt: &user.text,
                answer: &assistant.text,
                state,
                created,
                finished,
            });
        }
        Ok(result)
    }
}
