//! Independent terminal access point for a running Host v1.
mod host;

use host::Host;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    env,
    io::{self, BufRead, IsTerminal, Read},
    time::Duration,
};
use tokio::{sync::mpsc, time};
use uuid::Uuid;

type Result<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "Invalid command or identifier. Run vibeone-chat --help.";
const READ_ONLY: &str = "This project is read-only.";
const HELP: &str = "vibeone-chat [--retry UUID] COMMAND
  projects
  list PROJECT
  new PROJECT AGENT[,AGENT] TITLE
  history PROJECT SESSION [BEFORE]
  send PROJECT SESSION AGENT < draft.txt
  attach PROJECT SESSION [AGENT]

For local HTTP set CHAT_KEY_FILE. For HTTPS set CHAT_SERVER_FILE.\nCHAT_ORIGIN must match the selected Host.
Retry only the same new or send request. A send can start billable work.";

#[derive(Deserialize)]
struct Me {
    projects: Vec<Project>,
}
#[derive(Deserialize)]
struct Project {
    id: String,
    name: String,
    role: String,
}
#[derive(Deserialize)]
struct Space {
    agents: Vec<Agent>,
    sessions: Vec<Session>,
}
#[derive(Deserialize)]
struct Agent {
    id: String,
    name: String,
    engine: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    id: String,
    title: String,
    agent_ids: Vec<String>,
    queued: u64,
    paused: bool,
    archived: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    session: Session,
    turns: Vec<Turn>,
    has_more: bool,
}
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Turn {
    seq: u64,
    author: String,
    text: String,
    agent_id: String,
    status: String,
    answer: String,
}
#[derive(Deserialize)]
struct Receipt {
    id: String,
}

fn clean(text: &str) -> String {
    text.chars().map(|c| if c.is_control() || matches!(c,'\u{061c}'|'\u{200e}'|'\u{200f}'|'\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}'){'�'}else{c}).collect()
}
fn uuid(s: &str) -> Result<Uuid> {
    let id = Uuid::try_parse(s).map_err(|_| INVALID)?;
    if id.to_string() != s {
        return Err(INVALID);
    }
    Ok(id)
}
fn agent(s: &str) -> bool {
    s == "steward" || uuid(s).is_ok()
}
fn message(session: &str, who: &str, body: &str) -> Result<Value> {
    uuid(session)?;
    if !agent(who) || body.trim().is_empty() || body.len() > 32000 || body.contains('\0') {
        return Err(INVALID);
    }
    Ok(json!({"type":"turn.send","id":session,"agentId":who,"text":body}))
}
fn new_session(ids: &str, title: &str) -> Result<Value> {
    let ids: Vec<_> = ids.split(',').collect();
    if title.trim().is_empty()
        || title.len() > 240
        || title.contains(char::is_control)
        || !(1..=8).contains(&ids.len())
        || ids
            .iter()
            .enumerate()
            .any(|(i, id)| !agent(id) || ids[..i].contains(id))
    {
        return Err(INVALID);
    }
    Ok(json!({"type":"session.create","title":title,"agentIds":ids}))
}

struct Client {
    host: Host,
    base: String,
    write: bool,
}
impl Client {
    async fn submit(&self, key: Uuid, body: &Value) -> Result<()> {
        if !self.write {
            return Err(READ_ONLY);
        }
        let bytes = serde_json::to_vec(body).map_err(|_| INVALID)?;
        eprintln!("Request UUID {key}");
        let result: Receipt = self
            .host
            .request(&format!("{}/commands", self.base), Some((key, &bytes)))
            .await?;
        println!("{}", uuid(&result.id)?);
        Ok(())
    }
    async fn page(&self, id: &str, before: Option<&str>) -> Result<Page> {
        uuid(id)?;
        let mut path = format!("{}/sessions/{id}?limit=32", self.base);
        if let Some(raw) = before {
            let n = raw.parse::<i64>().map_err(|_| INVALID)?;
            if n <= 0 {
                return Err(INVALID);
            }
            path.push_str(&format!("&before={n}"));
        }
        let page: Page = self.host.get(&path).await?;
        if page.session.id != id {
            return Err("Unexpected conversation.");
        }
        Ok(page)
    }
}

impl Session {
    fn show(&self) {
        println!(
            "{}  {}  [{}]  queued={}{}{}",
            clean(&self.id),
            clean(&self.title),
            clean(&self.agent_ids.join(",")),
            self.queued,
            if self.paused { " paused" } else { "" },
            if self.archived { " archived" } else { "" }
        );
    }
}
impl Page {
    fn show(&self, previous: &[Turn]) {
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
        for t in &self.turns {
            if previous.contains(t) {
                continue;
            }
            println!(
                "#{} [{}] {} > {}  {}",
                t.seq,
                clean(&t.status),
                clean(&t.author),
                clean(&t.agent_id),
                clean(&t.text)
            );
            if !t.answer.is_empty() {
                println!("  {}", clean(&t.answer));
            }
        }
    }
}

// Block only this input reader, leaving the current-thread network loop free.
fn lines() -> mpsc::Receiver<String> {
    let (tx, rx) = mpsc::channel(1);
    std::thread::spawn(move || {
        let mut reader = io::stdin().lock();
        loop {
            let mut line = String::new();
            let Ok(1..=32010) = reader.by_ref().take(32011).read_line(&mut line) else {
                break;
            };
            if tx.blocking_send(line).is_err() {
                break;
            }
        }
    });
    rx
}

async fn attach(client: &Client, id: &str, who: Option<&String>) -> Result<()> {
    let page = client.page(id, None).await?;
    if let Some(a) = who {
        if !client.write || !io::stdin().is_terminal() {
            return Err("Sending requires a writable role and an interactive terminal.");
        }
        if !agent(a) || !page.session.agent_ids.contains(a) {
            return Err("Select an agent in this conversation.");
        }
        eprintln!("Use /send MESSAGE or /retry. Sending can start billable work.");
    } else {
        eprintln!("Read-only attachment.")
    }
    eprintln!("Use /quit to detach.");
    page.session.show();
    page.show(&[]);
    let mut previous = page.turns;
    let mut input = lines();
    let mut pending = None;
    let mut refresh = time::interval(Duration::from_secs(2));
    refresh.set_missed_tick_behavior(time::MissedTickBehavior::Skip);
    refresh.tick().await;
    loop {
        tokio::select! {
            _=refresh.tick()=>{
                let page=client.page(id,None).await?;
                page.show(&previous);
                previous=page.turns;
            }
            next=input.recv()=>{
                let Some(line)=next else{return Ok(())};
                let line=line.trim_end_matches(['\r','\n']);
                if line=="/quit"{return Ok(())}
                let Some(who)=who else{eprintln!("Read-only. Use /quit to detach.");continue};
                if let Some(body)=line.strip_prefix("/send ") && pending.is_none(){
                    let Ok(value)=message(id,who,body) else {eprintln!("Invalid message.");continue};
                    pending=Some((Uuid::new_v4(),value));
                }else if line!="/retry"||pending.is_none(){
                    eprintln!("Use /send MESSAGE, /retry for a pending request, or /quit.");continue
                }
                if let Some((key,value))=&pending{
                    match client.submit(*key,value).await{
                        Ok(())=>{pending=None;refresh.reset_immediately();}
                        Err(err)=>eprintln!("{err} Use /retry or /quit."),
                    }
                }
            }
        }
    }
}

async fn run(args: &[String]) -> Result<()> {
    if args.len() == 1 && matches!(args[0].as_str(), "--help" | "-h") {
        println!("{HELP}");
        return Ok(());
    }
    let (retry, args) = match args {
        [flag, key, rest @ ..] if flag == "--retry" => (Some(uuid(key)?), rest),
        _ => (None, args),
    };
    let [cmd, params @ ..] = args else {
        return Err(INVALID);
    };
    if retry.is_some() && !matches!(cmd.as_str(), "new" | "send") {
        return Err(INVALID);
    }
    let host = Host::load()?;
    let me: Me = host.get("/v1/me").await?;
    if cmd == "projects" && params.is_empty() {
        for p in me.projects {
            println!("{}  {}  {}", clean(&p.id), clean(&p.name), clean(&p.role))
        }
        return Ok(());
    }
    let [project, rest @ ..] = params else {
        return Err(INVALID);
    };
    if project.len() > 48
        || !project.starts_with(|c: char| c.is_ascii_alphabetic())
        || !project
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        return Err(INVALID);
    }
    let access = me
        .projects
        .iter()
        .find(|p| &p.id == project)
        .ok_or("Project unavailable.")?;
    let client = Client {
        host,
        base: format!("/v1/projects/{project}"),
        write: matches!(access.role.as_str(), "admin" | "member"),
    };
    match (cmd.as_str(), rest) {
        ("list", []) => {
            let space: Space = client.host.get(&format!("{}/space", client.base)).await?;
            for a in space.agents {
                println!(
                    "@{}  {}  {}",
                    clean(&a.id),
                    clean(&a.name),
                    clean(&a.engine)
                )
            }
            for s in space.sessions {
                s.show()
            }
        }
        ("history", [id, tail @ ..]) if tail.len() <= 1 => {
            let page = client.page(id, tail.first().map(String::as_str)).await?;
            page.session.show();
            page.show(&[]);
        }
        ("attach", [id, tail @ ..]) if tail.len() <= 1 => {
            return attach(&client, id, tail.first()).await;
        }
        ("new", [agents, title]) => {
            return client
                .submit(
                    retry.unwrap_or_else(Uuid::new_v4),
                    &new_session(agents, title)?,
                )
                .await;
        }
        ("send", [id, who]) => {
            if !client.write {
                return Err(READ_ONLY);
            }
            let mut data = String::new();
            io::stdin()
                .take(32001)
                .read_to_string(&mut data)
                .map_err(|_| INVALID)?;
            return client
                .submit(
                    retry.unwrap_or_else(Uuid::new_v4),
                    &message(id, who, &data)?,
                )
                .await;
        }
        _ => return Err(INVALID),
    }
    Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let Some(args) = env::args_os()
        .skip(1)
        .map(|s| s.into_string().ok())
        .collect::<Option<Vec<_>>>()
    else {
        eprintln!("{INVALID}");
        std::process::exit(1)
    };
    if let Err(err) = run(&args).await {
        eprintln!("{err}");
        std::process::exit(1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_ambiguous_or_invalid_members_and_payloads() {
        let id = Uuid::new_v4().to_string();
        assert!(new_session("steward,steward", "title").is_err());
        assert!(new_session(&format!("steward,{id}"), "title").is_ok());
        assert!(message("x/../../me", "steward", "text").is_err());
        assert!(message(&id, "", "text").is_err());
        assert!(message(&id, "steward", &"界".repeat(10667)).is_err());
        assert!(message(&id, "steward", "hello").is_ok());
    }
    #[test]
    fn strips_terminal_and_directional_controls() {
        let text = clean("中\x1b]52;test\x07\r\n\u{009b}\u{202e}\u{2066}");
        assert!(text.starts_with('中'));
        assert!(!text.contains(char::is_control));
        assert!(!text.contains(['\u{202e}', '\u{2066}']));
    }
}
