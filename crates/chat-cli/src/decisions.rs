//! Read a bounded projection from the user's Host. Agent prompts are
//! untrusted display data and cannot supply commands or decisions.
pub(super) mod review;
mod terminal;
use super::*;
const STALE: &str = "Request unavailable, changed or expired. Check the inbox.";
use std::collections::HashSet;

const REQUEST: &str = "Unexpected or unsupported tool request.";
const MAX_TIME: u64 = 9_007_199_254_740_991;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Inbox {
    now: u64,
    items: Vec<Pending>,
    recent: Vec<Recent>,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Pending {
    turn_id: String,
    session_id: String,
    expires_at: u64,
    request: Prompt,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Recent {
    id: String,
    turn_id: String,
    session_id: String,
    updated_at: u64,
    tool: String,
    state: String,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields, tag = "tool")]
enum Prompt {
    Edit(Change),
    Write(Change),
    AskUserQuestion {
        id: String,
        questions: Vec<Question>,
    },
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Change {
    id: String,
    path: String,
    bytes: u32,
    removed: u32,
    all: bool,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Question {
    question: String,
    multi_select: bool,
    options: Vec<Choice>,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Choice {
    label: String,
    description: String,
}

fn safe(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max && !value.chars().any(view::control)
}

impl Change {
    fn valid(&self) -> bool {
        self.bytes <= 1 << 20
            && self.removed <= 1 << 20
            && safe(&self.path, 512)
            && !self.path.contains(['\\', ':'])
            && self.path.split('/').all(|part| {
                let lower = part.to_ascii_lowercase();
                !part.is_empty()
                    && part.trim() == part
                    && !part.starts_with('.')
                    && !matches!(
                        lower.as_str(),
                        "credentials" | "credentials.json" | "id_rsa" | "id_ed25519"
                    )
                    && ![".pem", ".key", ".p12", ".pfx", ".jks"]
                        .iter()
                        .any(|ext| lower.ends_with(ext))
            })
    }
}

impl Question {
    fn valid(&self) -> bool {
        let mut seen = HashSet::new();
        safe(&self.question, 1024)
            && (2..=4).contains(&self.options.len())
            && self.options.iter().all(|item| {
                safe(&item.label, 160)
                    && seen.insert(&item.label)
                    && item.description.len() <= 512
                    && !item.description.chars().any(view::control)
            })
    }
}

impl Prompt {
    fn id(&self) -> &str {
        match self {
            Self::Edit(change) | Self::Write(change) => &change.id,
            Self::AskUserQuestion { id, .. } => id,
        }
    }
    fn valid(&self) -> bool {
        match self {
            Self::Edit(change) => change.valid(),
            Self::Write(change) => change.valid() && change.removed == 0 && !change.all,
            Self::AskUserQuestion { questions, .. } => {
                let mut seen = HashSet::new();
                (1..=4).contains(&questions.len())
                    && questions
                        .iter()
                        .all(|q| q.valid() && seen.insert(&q.question))
            }
        }
    }
    fn summary(&self) -> String {
        match self {
            Self::Edit(change) => format!(
                "Edit {}  {} bytes  removed={}  all={}",
                change.path, change.bytes, change.removed, change.all
            ),
            Self::Write(change) => format!("Write {}  {} bytes", change.path, change.bytes),
            Self::AskUserQuestion { questions, .. } => {
                format!("AskUserQuestion  count={}", questions.len())
            }
        }
    }
}

impl Inbox {
    fn pending(&self, id: &str) -> Result<&Pending> {
        self.items
            .iter()
            .find(|p| p.request.id() == id && p.expires_at > self.now)
            .ok_or(STALE)
    }

    fn validate(&self) -> Result<()> {
        let mut ids = HashSet::new();
        let valid = |id: &str| uuid(id).is_ok();
        if !(1..=MAX_TIME).contains(&self.now)
            || self.items.len() + self.recent.len() > 21
            || self.recent.len() > 20
            || self.items.iter().any(|p| {
                !valid(&p.turn_id)
                    || !valid(&p.session_id)
                    || !valid(p.request.id())
                    || !(1..=MAX_TIME).contains(&p.expires_at)
                    || p.expires_at > self.now + 180_000
                    || !ids.insert(p.request.id())
                    || !p.request.valid()
            })
            || self.recent.iter().any(|r| {
                !valid(&r.id)
                    || !valid(&r.turn_id)
                    || !valid(&r.session_id)
                    || !(1..=MAX_TIME).contains(&r.updated_at)
                    || !ids.insert(&r.id)
                    || !matches!(r.tool.as_str(), "Write" | "Edit" | "AskUserQuestion")
                    || !matches!(
                        r.state.as_str(),
                        "allowed" | "denied" | "expired" | "cancelled"
                    )
            })
        {
            return Err(REQUEST);
        }
        Ok(())
    }
}

async fn fetch(client: &Client) -> Result<Inbox> {
    if !client.write {
        return Err(READ_ONLY);
    }
    let inbox: Inbox = client
        .host
        .get(&format!("{}/resources/inbox/current", client.base))
        .await?;
    inbox.validate()?;
    Ok(inbox)
}

pub(super) async fn show(client: &Client) -> Result<()> {
    let inbox = fetch(client).await?;
    if inbox.items.is_empty() {
        println!("No pending requests.");
    }
    for item in inbox.items {
        println!(
            "{}  {}  remaining={}s  session={}  turn={}",
            item.request.id(),
            item.request.summary(),
            item.expires_at.saturating_sub(inbox.now) / 1000,
            item.session_id,
            item.turn_id
        );
    }
    for r in inbox.recent {
        println!(
            "{}  [{}] {}  session={}  turn={}  updated={}",
            r.id, r.state, r.tool, r.session_id, r.turn_id, r.updated_at
        );
    }
    Ok(())
}
