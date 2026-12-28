//! Independent terminal access point for a running Host v1.
mod catalog;
mod commands;
mod decisions;
mod host;
mod library;
mod lookup;
mod personal;
mod teams;
mod view;
use view::{Me, Page, Space, clean};

use host::Host;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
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
  status [PROJECT]
  projects
  personal list
  personal create NAME
  personal rename PROJECT REVISION NAME
  personal archive|restore PROJECT REVISION
  team list
  team PROJECT PRESET ENGINE[,ENGINE] [--apply --confirm DIGEST]
  plugins list
  plugins create ABSOLUTE_NEW_DIRECTORY APP_ID
  plugins check ABSOLUTE_SOURCE_DIRECTORY [--syntax]  (optional app-syntax build)
  plugins verify|publish --source DIR --signature FILE.sig --signers FILE.signers
      --principal NAME --sha256 EXPECTED_DIGEST [--revocations FILE.pub|FILE.krl]\n      Add --web WEB_ROOT for publish. Preview before --apply --confirm DIGEST.
  list PROJECT
  new PROJECT AGENT[,AGENT] TITLE
  rename PROJECT SESSION TITLE
  pin|unpin|archive|restore|pause|resume PROJECT SESSION
  members PROJECT SESSION CURRENT_AGENTS NEW_AGENTS
  reset PROJECT SESSION --forget-context
  clear PROJECT SESSION TOTAL_TURN_COUNT
  cancel PROJECT TURN
  inbox PROJECT
  review PROJECT REQUEST_UUID   (local foreground terminal only)
  queue PROJECT SESSION
  order PROJECT SESSION CURRENT_TURNS NEW_TURNS
  revise PROJECT TURN < change.json
  dispatch PROJECT SESSION AGENT[,AGENT] [low|medium|high] < draft.txt
  agent-new PROJECT codex|claude NAME < role.txt
  agent-edit PROJECT AGENT NAME < role.txt
  agent-remove PROJECT AGENT --confirm-remove
  library PROJECT [OFFSET]
  document PROJECT DOCUMENT [OFFSET]
  history PROJECT SESSION [BEFORE]
  lookup PROJECT [BEFORE_UUID] < query.txt
  send PROJECT SESSION AGENT < draft.txt
  attach PROJECT SESSION [AGENT]

For local HTTP set CHAT_KEY_FILE. For HTTPS set CHAT_SERVER_FILE.\nCHAT_ORIGIN must match the selected Host.
Use comma lists and exact previous/text strings in change.json.\nRetry identical writes only. Each dispatch recipient can incur costs.\nSending or resuming can start billable work.";

#[derive(Deserialize)]
struct Receipt {
    id: String,
}

fn digest(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn uuid(s: &str) -> Result<Uuid> {
    let id = Uuid::try_parse(s).map_err(|_| INVALID)?;
    if id.to_string() != s {
        return Err(INVALID);
    }
    Ok(id)
}
fn valid_project(project: &str) -> bool {
    project.len() <= 48
        && project.starts_with(|c: char| c.is_ascii_alphabetic())
        && project
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn agent(s: &str) -> bool {
    s == "steward" || uuid(s).is_ok()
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
            .command(&format!("{}/commands", self.base), key, &bytes)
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
        eprintln!(
            "Use /send MESSAGE, /cancel TURN, /pause, /resume or /retry. Sending or resuming can start billable work."
        );
    } else {
        eprintln!("Read-only attachment.")
    }
    eprintln!("Use /quit to detach.");
    page.session.show();
    page.show(&[]);
    let mut previous = page.turns;
    let mut summary = page.session;
    let mut input = lines();
    let mut pending = None;
    let mut refresh = time::interval(Duration::from_secs(2));
    refresh.set_missed_tick_behavior(time::MissedTickBehavior::Skip);
    refresh.tick().await;
    loop {
        tokio::select! {
            _=refresh.tick()=>{
                let page=client.page(id,None).await?;
                if page.session!=summary {page.session.show()}
                page.show(&previous);
                summary=page.session;
                previous=page.turns;
            }
            next=input.recv()=>{
                let Some(line)=next else{return Ok(())};
                let line=line.trim_end_matches(['\r','\n']);
                if line=="/quit"{return Ok(())}
                let Some(who)=who else{eprintln!("Read-only. Use /quit to detach.");continue};
                if pending.is_none(){
                    let Ok(value)=commands::interactive(line,id,who) else {
                        eprintln!("Use /send MESSAGE, /cancel TURN, /pause, /resume or /quit.");continue
                    };
                    pending=Some((Uuid::new_v4(),value));
                }else if line!="/retry"{
                    eprintln!("Use /retry for the pending request or /quit.");continue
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
    if retry.is_some() && !commands::writable(cmd) && !matches!(cmd.as_str(), "personal" | "team") {
        return Err(INVALID);
    }
    if cmd == "team" && params == ["list"] {
        if retry.is_some() {
            return Err(INVALID);
        }
        return teams::list();
    }
    if cmd == "plugins"
        && let [subcommand, flags @ ..] = params
    {
        match subcommand.as_str() {
            "verify" | "publish" => return catalog::offline::run(subcommand, flags),
            "create" => return catalog::author::create(flags),
            "check" => return catalog::author::check(flags),
            "list" if flags.is_empty() => (),
            _ => return Err(INVALID),
        }
    }
    let host = Host::load()?;
    let me: Me = host.get("/v1/me").await?;
    if cmd == "personal" {
        return personal::run(&host, &me, params, retry).await;
    }
    if cmd == "plugins" && params == ["list"] {
        return catalog::show(&host, &me).await;
    }
    if cmd == "status" && params.is_empty() {
        println!("host={}  projects={}", clean(&me.host), me.projects.len());
        return Ok(());
    }
    if cmd == "projects" && params.is_empty() {
        for p in me.projects {
            println!("{}  {}  {}", clean(&p.id), clean(&p.name), clean(&p.role))
        }
        return Ok(());
    }
    let [project, rest @ ..] = params else {
        return Err(INVALID);
    };
    if !valid_project(project) {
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
        ("team", args) => return teams::run(&client, access, me.user.as_ref(), args, retry).await,
        ("list" | "status", []) => {
            let space: Space = client.host.get(&format!("{}/space", client.base)).await?;
            if cmd == "status" {
                space.status(&me.host, access)
            } else {
                space.show()
            }
        }
        (cmd @ ("library" | "document"), args) => {
            return library::read(&client, &me.host, &access.role, cmd, args).await;
        }
        ("review", [id]) => return decisions::review::run(&client, &me, project, id).await,
        ("inbox", []) => return decisions::show(&client).await,
        ("queue", [id]) => return commands::queue::show(&client, id).await,
        ("lookup", args) => return lookup::run(&client, project, args).await,
        ("history", [id, tail @ ..]) if tail.len() <= 1 => {
            let page = client.page(id, tail.first().map(String::as_str)).await?;
            page.session.show();
            page.show(&[]);
        }
        ("attach", [id, tail @ ..]) if tail.len() <= 1 => {
            return attach(&client, id, tail.first()).await;
        }
        (name, rest) if commands::writable(name) => {
            let payload = commands::build(name, rest, &access.role)?;
            return client
                .submit(retry.unwrap_or_else(Uuid::new_v4), &payload)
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
    use commands::{message, new_session};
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
