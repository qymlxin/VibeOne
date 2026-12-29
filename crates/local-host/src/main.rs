mod activity;
mod additions;
mod commands;
mod config;
mod desktop;
mod devices;
mod error;
mod insights;
mod node;
#[cfg(unix)]
mod personal;
mod projects;
mod records;
mod search;
mod store;
mod web;

use crate::{
    config::Policy,
    error::{Error, Result, check},
    web::Web,
};
use axum::{
    Json, Router,
    body::{HttpBody, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, Method},
    response::{IntoResponse, Response},
};
use rusqlite::{Connection, TransactionBehavior};
use serde_json::json;
use std::{
    env, fs,
    net::SocketAddr,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::net::TcpListener;

struct Host {
    policy: Policy,
    // Close readers first. SQLite needs a writable final connection to
    // checkpoint and clean up the WAL during a sole-owner shutdown.
    reader: search::Reader,
    db: Mutex<Connection>,
    web: Option<Web>,
}
impl Host {
    fn new(policy: Policy, connection: Connection, web: Option<Web>) -> Result<Self> {
        connection.execute_batch(include_str!("devices.sql"))?;
        projects::install(&connection, &policy)?;
        if policy.desktop {
            connection.execute_batch(include_str!("desktop.sql"))?;
        }
        let reader = search::Reader::open(&connection)?;
        Ok(Self {
            policy,
            db: Mutex::new(connection),
            reader,
            web,
        })
    }
    fn transaction<T>(&self, op: impl FnOnce(&Connection, i64) -> Result<T>) -> Result<T> {
        let mut db = self.db.lock().map_err(|_| Error::Unavailable)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let now = store::clock()?;
        store::expire(&tx, now)?;
        let result = op(&tx, now)?;
        tx.commit()?;
        Ok(result)
    }
    async fn handle(&self, req: Request) -> Result<Response> {
        let (parts, body) = req.into_parts();
        let headers = &parts.headers;
        let host = one(headers, "host")?.ok_or(Error::Forbidden)?;
        let origin = one(headers, "origin")?;
        if !host.eq_ignore_ascii_case(&self.policy.host)
            || origin.is_some_and(|o| o != self.policy.origin)
        {
            return Err(Error::Forbidden);
        }
        let path = parts.uri.path();
        let get = parts.method == Method::GET;
        if get && path == "/healthz" {
            return Ok(Json(json!({"status":"ok"})).into_response());
        }
        if !path.starts_with("/v1/") {
            return if get {
                self.web.as_ref().ok_or(Error::Missing)?.get(path)
            } else {
                Err(Error::Missing)
            };
        }
        let route: Vec<_> = path[4..].split('/').collect();
        if matches!(&route[..], ["devices", ..] | ["projects", _, "devices"]) {
            if self.policy.desktop {
                return Err(Error::Forbidden);
            }
            return devices::handle(self, &route, &parts, body).await;
        }
        let token = one(headers, "authorization")?
            .and_then(|a| a.strip_prefix("Bearer "))
            .ok_or(Error::Unauthorized)?;
        let credential = config::hash(token.as_bytes());
        // Static configuration is immutable. Personal projects can be archived
        // while the body arrives, so resolve their membership inside the transaction.
        let static_role = if let ["nodes", p, _] = &route[..] {
            if self.policy.desktop {
                if origin.is_some() {
                    return Err(Error::Forbidden);
                }
                let db = self.db.lock().map_err(|_| Error::Unavailable)?;
                desktop::worker(&db, p, &credential)?;
            } else if !self.policy.managed(p) {
                self.policy.node(&credential, p)?;
            }
            None
        } else {
            let user = self.policy.user(&credential)?;
            if self.policy.desktop && !get && origin != Some(self.policy.origin.as_str()) {
                return Err(Error::Forbidden);
            }
            match &route[..] {
                ["projects", p, ..] if !self.policy.managed(p) => {
                    Some(self.policy.member(user, p)?)
                }
                _ => None,
            }
        };
        let key = one(headers, "idempotency-key")?;
        let query = parts.uri.query();
        if !matches!(&route[..], ["projects", _, "sessions", _]) {
            check(query.is_none())?;
        }
        if !get {
            if parts.method != Method::POST {
                return Err(Error::Missing);
            }
            check(one(headers, "content-type")?.is_some_and(|s| {
                s.split(';')
                    .next()
                    .is_some_and(|m| m.trim().eq_ignore_ascii_case("application/json"))
            }))?;
        }
        let management = route == ["personal", "projects"];
        let lookup = matches!(&route[..], ["projects", _, "lookup"]);
        if (management || lookup) && !get && origin != Some(self.policy.origin.as_str()) {
            return Err(Error::Forbidden);
        }
        let max = if lookup {
            1024
        } else if management {
            4096
        } else {
            2 << 20
        };
        let admission = match &route[..] {
            ["projects", p, "commands"] if !get => desktop::Admission::capture(self, p)?,
            _ => desktop::Admission::Ordinary,
        };
        let data = tokio::time::timeout(Duration::from_secs(10), to_bytes(body, max))
            .await
            .map_err(|_| Error::Invalid)?
            .map_err(|_| Error::TooLarge)?;
        check(!get || data.is_empty())?;
        let answer = match &route[..] {
            ["me", "activity", filter, page] if get => {
                check(key.is_none())?;
                let user = self.policy.user(&credential)?;
                activity::list(&self.reader, &self.policy, user, filter, page).await?
            }
            ["me"] if get => {
                let user = self.policy.user(&credential)?;
                if self.policy.personal_root.is_some() {
                    self.transaction(|db, _| projects::profile(db, &self.policy, user))?
                } else {
                    self.policy.me(user)
                }
            }
            ["personal", "projects"] => {
                projects::manage(self, self.policy.user(&credential)?, key, &data, get)?
            }
            ["projects", p, "lookup"] if !get => {
                check(key.is_none())?;
                let owner = if self.policy.managed(p) {
                    Some(self.policy.user(&credential)?.id.clone())
                } else {
                    None
                };
                self.reader.lookup(p, owner, &data).await?
            }
            ["projects", p, "resources", "records", collection] if get => {
                let owner = if self.policy.managed(p) {
                    Some(self.policy.user(&credential)?.id.clone())
                } else {
                    None
                };
                let collection = collection.to_string();
                self.reader
                    .snapshot(p, owner, move |db, p, stop| {
                        records::list(db, p, &collection, stop)
                    })
                    .await?
            }
            ["projects", p, "resources", "insights", id] if get => {
                if *id != "current" {
                    return Err(Error::Missing);
                }
                let managed = self.policy.managed(p);
                let owner = if managed {
                    Some(self.policy.user(&credential)?.id.clone())
                } else {
                    None
                };
                let members = self.policy.member_count(p)?;
                let configured = if self.policy.desktop {
                    let db = self.db.lock().map_err(|_| Error::Unavailable)?;
                    self.runner_visible(&db, p)?
                } else {
                    managed || self.policy.has_runner(p)
                };
                self.reader
                    .snapshot(p, owner, move |db, p, stop| {
                        insights::read(db, p, members, configured, store::clock()?, stop)
                    })
                    .await?
            }
            ["projects", p, tail @ ..] => {
                let user = self.policy.user(&credential)?;
                self.transaction(|db, now| {
                    let role = match static_role {
                        Some(role) => role,
                        None => self.policy.project_role(db, user, p)?,
                    };
                    match tail {
                        ["space"] if get => store::space(db, p, now, self.runner_visible(db, p)?),
                        ["sessions", id] if get => {
                            check(commands::uuid(id))?;
                            store::detail(db, p, id, query)
                        }
                        ["resources", kind, id] if get => {
                            if *kind == "inbox" && role == config::Role::Viewer {
                                return Err(Error::Forbidden);
                            }
                            if matches!(*kind, "library" | "archive") && !self.policy.managed(p) {
                                self.policy.solo_admin(user, p)?;
                            }
                            additions::resource(db, p, kind, id, user)
                        }
                        ["commands"] if !get => {
                            let scope = commands::Scope {
                                admission,
                                same_origin: origin == Some(self.policy.origin.as_str()),
                                project: p,
                                user,
                                role,
                            };
                            commands::apply(db, scope, key.ok_or(Error::Invalid)?, &data, now)
                        }
                        _ => Err(Error::Missing),
                    }
                })?
            }
            ["nodes", p, action] if !get => self.transaction(|db, now| {
                let supervised = self.policy.desktop;
                if supervised {
                    desktop::worker(db, p, &credential)?;
                } else if self.policy.managed(p) {
                    projects::node(db, &self.policy, p, &credential)?;
                }
                match *action {
                    "poll" => node::poll(db, p, &data, now, supervised),
                    "heartbeat" | "finish" => {
                        node::report(db, p, &data, now, *action == "finish", supervised)
                    }
                    _ => Err(Error::Missing),
                }
            })?,
            _ => return Err(Error::Missing),
        };
        Ok(Json(answer).into_response())
    }
}
fn one<'a>(headers: &'a HeaderMap, key: &str) -> Result<Option<&'a str>> {
    let mut values = headers.get_all(key).iter();
    let value = values
        .next()
        .map(|h| h.to_str().map_err(|_| Error::Invalid))
        .transpose()?;
    check(values.next().is_none())?;
    Ok(value)
}
struct Admission {
    reads: tokio::sync::Semaphore,
    incoming: tokio::sync::Semaphore,
}
impl Admission {
    const fn new() -> Self {
        Self {
            reads: tokio::sync::Semaphore::const_new(64),
            incoming: tokio::sync::Semaphore::const_new(32),
        }
    }
    fn enter(&self, req: &Request) -> Option<tokio::sync::SemaphorePermit<'_>> {
        // Only a completed GET stream is known not to need a body buffer.
        // Never rely on Content-Length or the declared method alone.
        let slots = if req.method() == Method::GET && req.body().is_end_stream() {
            &self.reads
        } else {
            &self.incoming
        };
        slots.try_acquire().ok()
    }
}
async fn serve(State(host): State<Arc<Host>>, req: Request) -> Response {
    static BUDGET: Admission = Admission::new();
    let mut out = if let Some(_slot) = BUDGET.enter(&req) {
        host.handle(req)
            .await
            .unwrap_or_else(IntoResponse::into_response)
    } else {
        Error::Unavailable.into_response()
    };
    for (name, value) in [
        ("cache-control", "no-store"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        (
            "content-security-policy",
            "default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        ),
    ] {
        out.headers_mut()
            .insert(name, axum::http::HeaderValue::from_static(value));
    }
    out
}
fn app(host: Arc<Host>) -> Router {
    Router::new().fallback(serve).with_state(host)
}

// The packaged personal desktop holds an empty, private pipe for the life
// of its Host. EOF (or unexpected input) is a stop signal, never a command.
#[cfg(unix)]
fn desktop_lifetime() -> Result<impl Future<Output = ()>> {
    use rustix::fs::{FileType, fstat};
    use tokio::net::{UnixStream, unix::pipe::Receiver};
    enum Channel {
        Pipe(Receiver),
        Socket(UnixStream),
    }
    let input = rustix::io::dup(std::io::stdin()).map_err(|_| Error::Invalid)?;
    let stat = fstat(&input).map_err(|_| Error::Invalid)?;
    let channel = match FileType::from_raw_mode(stat.st_mode) {
        FileType::Fifo => {
            Channel::Pipe(Receiver::from_owned_fd(input).map_err(|_| Error::Invalid)?)
        }
        // Node may implement child stdin with a Unix socket pair.
        FileType::Socket => {
            let stream = std::os::unix::net::UnixStream::from(input);
            stream.peer_addr().map_err(|_| Error::Invalid)?;
            stream.set_nonblocking(true).map_err(|_| Error::Invalid)?;
            Channel::Socket(UnixStream::from_std(stream).map_err(|_| Error::Unavailable)?)
        }
        _ => return Err(Error::Invalid),
    };
    Ok(async move {
        let _ = match channel {
            Channel::Pipe(p) => p.readable().await,
            Channel::Socket(s) => s.readable().await,
        };
    })
}

const USAGE: &str =
    "usage: vibeone-local [init DIR | serve DIR [--until-stdin-closes | --desktop]]";
async fn run() -> Result<()> {
    let args = env::args_os().skip(1).collect::<Vec<_>>();
    #[cfg(unix)]
    let mut lifetime = None;
    #[cfg(unix)]
    let mut desktop = None;
    let directory: Option<PathBuf> = match args.as_slice() {
        [] => None,
        [help] if help == "--help" => {
            println!("{USAGE}");
            return Ok(());
        }
        #[cfg(unix)]
        [op, path] if op == "init" => {
            personal::init(path.as_ref())?;
            println!(
                "Personal Host initialized. Use owner.key for the browser and node.key for the execution node."
            );
            return Ok(());
        }
        #[cfg(unix)]
        [op, path] if op == "serve" => Some(PathBuf::from(path)),
        #[cfg(unix)]
        [op, path, flag] if op == "serve" && flag == "--desktop" => {
            let root = PathBuf::from(path);
            desktop = Some(desktop::control::Control::open(&root)?);
            Some(root)
        }
        #[cfg(unix)]
        [op, path, flag] if op == "serve" && flag == "--until-stdin-closes" => {
            lifetime = Some(desktop_lifetime()?);
            Some(PathBuf::from(path))
        }
        _ => {
            eprintln!("{USAGE}");
            return Err(Error::Invalid);
        }
    };
    let listen: SocketAddr = env::var("CHAT_LISTEN")
        .unwrap_or_else(|_| "127.0.0.1:4320".into())
        .parse()
        .map_err(|_| Error::Invalid)?;
    let origin = env::var("CHAT_ORIGIN").unwrap_or_else(|_| format!("http://{listen}"));
    let (policy, path) = match directory {
        #[cfg(unix)]
        Some(dir) => match &desktop {
            Some(child) => personal::load_as(&dir, origin, listen, Some(&child.owner)),
            None => personal::load(&dir, origin, listen),
        }
        .inspect_err(|_| {
            eprintln!("Personal Host private directory validation failed.");
        })?,
        #[cfg(not(unix))]
        Some(_) => return Err(Error::Invalid),
        None => {
            let config = env::var_os("CHAT_CONFIG").ok_or(Error::Invalid)?;
            let raw = fs::read(config).map_err(|_| Error::Invalid)?;
            check(raw.len() <= 2 << 20)?;
            let policy = Policy::load(&raw, origin, listen, |key| env::var(key).ok())?;
            let path = PathBuf::from(env::var_os("CHAT_DB").ok_or(Error::Invalid)?);
            (policy, path)
        }
    };
    let web = env::var_os("CHAT_WEB")
        .map(PathBuf::from)
        .map(|p| Web::open(&p))
        .transpose()?;

    let socket = TcpListener::bind(listen)
        .await
        .map_err(|_| Error::Unavailable)?;
    let connection = store::open(&path, &policy)?;
    let host = Arc::new(Host::new(policy, connection, web)?);
    #[cfg(unix)]
    if let Some(channel) = desktop.as_mut() {
        drop(host.web.as_ref().ok_or(Error::Invalid)?.get("/")?);
        channel.ready().await?;
    }
    let sweeper = host.clone();
    let maintenance = tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            if sweeper.transaction(|_, _| Ok(())).is_err() {
                eprintln!("Could not check expired turns")
            }
        }
    });
    if !host.policy.desktop {
        eprintln!("VibeOne local Host listening on {listen}");
    }
    #[cfg(unix)]
    let supervised = host.clone();
    let result = axum::serve(socket, app(host.clone()))
        .with_graceful_shutdown(async move {
            #[cfg(unix)]
            if let Some(channel) = desktop {
                tokio::select! {
                    _ = shutdown() => (),
                    _ = channel.listen(&supervised) => (),
                }
                if supervised
                    .transaction(|db, now| desktop::revoke(db, None, now))
                    .is_err()
                {
                    eprintln!("Could not interrupt the desktop lease.");
                }
                return;
            }
            #[cfg(unix)]
            if let Some(pipe) = lifetime {
                tokio::select! {
                    _ = shutdown() => (),
                    _ = pipe => (),
                }
                return;
            }
            shutdown().await;
        })
        .await;
    maintenance.abort();
    let _ = maintenance.await;
    host.reader.close().await;
    result.map_err(|_| Error::Unavailable)
}
async fn shutdown() {
    #[cfg(unix)]
    if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
    {
        tokio::select! {_=term.recv()=>(),_=tokio::signal::ctrl_c()=>()}
        return;
    }
    let _ = tokio::signal::ctrl_c().await;
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> std::process::ExitCode {
    if run().await.is_err() {
        eprintln!(
            "Local Host could not start. Check the personal directory, file permissions, configuration, credentials, database and listener."
        );
        return std::process::ExitCode::FAILURE;
    }
    std::process::ExitCode::SUCCESS
}

#[cfg(test)]
mod tests;
