//! Project only user-facing Host fields and neutralize terminal controls.
//! Unknown fields, SDK state and provider events are never printed.
use serde::Deserialize;

pub(crate) fn control(c: char) -> bool {
    c.is_control()
        || matches!(c,'\u{061c}'|'\u{200e}'|'\u{200f}'|'\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
}

pub(crate) fn clean(text: &str) -> String {
    text.chars()
        .map(|c| if control(c) { '�' } else { c })
        .collect()
}

pub(crate) fn body(text: &str) -> String {
    text.lines().map(clean).collect::<Vec<_>>().join("\n    │ ")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Me {
    pub host: String,
    #[serde(default)]
    pub personal_projects: bool,
    pub user: Option<Actor>,
    pub projects: Vec<Project>,
}
#[derive(Deserialize)]
pub(crate) struct Actor {
    pub id: String,
}
#[derive(Deserialize)]
pub(crate) struct Project {
    pub id: String,
    pub name: String,
    pub role: String,
}

#[derive(Deserialize)]
pub(crate) struct Space {
    agents: Vec<Agent>,
    sessions: Vec<Session>,
    #[serde(default)]
    engines: Vec<String>,
}
#[derive(Deserialize)]
struct Agent {
    id: String,
    name: String,
    engine: String,
}
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Session {
    pub id: String,
    title: String,
    pub agent_ids: Vec<String>,
    queued: u64,
    paused: bool,
    archived: bool,
    pinned: bool,
    active: bool,
    turn_count: u64,
}

impl Space {
    pub fn status(&self, host: &str, project: &Project) {
        println!(
            "host={}  project={}  role={}",
            clean(host),
            clean(&project.id),
            clean(&project.role)
        );
        let queued = self
            .sessions
            .iter()
            .fold(0u64, |total, s| total.saturating_add(s.queued));
        let active = self.sessions.iter().filter(|s| s.active).count();
        println!(
            "agents={}  sessions={}  queued={}  active={}",
            self.agents.len(),
            self.sessions.len(),
            queued,
            active
        );
        println!("online=[{}]", clean(&self.engines.join(",")));
    }
    pub fn show(&self) {
        for a in &self.agents {
            println!(
                "@{}  {}  {}",
                clean(&a.id),
                clean(&a.name),
                clean(&a.engine)
            );
        }
        for s in &self.sessions {
            s.show()
        }
    }
}

impl Session {
    pub fn show(&self) {
        println!(
            "{}  {}  [{}]  turns={}  queued={}{}{}{}{}",
            clean(&self.id),
            clean(&self.title),
            clean(&self.agent_ids.join(",")),
            self.turn_count,
            self.queued,
            if self.pinned { " pinned" } else { "" },
            if self.active { " active" } else { "" },
            if self.paused { " paused" } else { "" },
            if self.archived { " archived" } else { "" }
        );
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    pub session: Session,
    pub turns: Vec<Turn>,
    has_more: bool,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Turn {
    id: String,
    seq: u64,
    author: String,
    text: String,
    agent_id: String,
    status: String,
    answer: String,
    #[serde(default)]
    steps: Vec<Step>,
    error: Option<String>,
    usage: Option<Usage>,
    dispatch: Option<Dispatch>,
}

#[derive(Deserialize, PartialEq)]
struct Step {
    kind: String,
    text: String,
}

#[derive(Deserialize, PartialEq)]
struct Usage {
    input: u64,
    output: u64,
}

#[derive(Deserialize, PartialEq)]
struct Dispatch {
    id: String,
    index: u64,
    total: u64,
    images: u64,
    effort: Option<String>,
}

impl Page {
    pub fn show(&self, previous: &[Turn]) {
        if self.has_more
            && previous.is_empty()
            && let Some(first) = self.turns.first()
        {
            println!("Older history before {}", first.seq)
        }
        if let (Some(last), Some(first)) = (previous.last(), self.turns.first())
            && first.seq > last.seq.saturating_add(1)
        {
            println!("History gap. Read history before {}", first.seq);
        }
        for turn in &self.turns {
            if !previous.contains(turn) {
                turn.show();
            }
        }
    }
}

impl Turn {
    fn show(&self) {
        println!(
            "#{} [{}] {}  {} > {}  {}",
            self.seq,
            clean(&self.status),
            clean(&self.id),
            clean(&self.author),
            clean(&self.agent_id),
            body(&self.text)
        );
        if let Some(d) = &self.dispatch {
            println!(
                "  dispatch={}  {}/{}  images={}  effort={}",
                clean(&d.id),
                d.index,
                d.total,
                d.images,
                clean(d.effort.as_deref().unwrap_or("default"))
            );
        }
        for step in &self.steps {
            println!("  [{}] {}", clean(&step.kind), body(&step.text));
        }
        if !self.answer.is_empty() {
            println!("  {}", body(&self.answer));
        }
        if let Some(error) = &self.error {
            println!("  error={}", clean(error))
        }
        if let Some(u) = &self.usage {
            println!("  input={}  output={}", u.input, u.output);
        }
    }
}
