//! A single supervised child. Only this channel can activate the worker.
//! No request, response, directory or secret is logged.
use super::{INSTANCE, revoke};
use crate::{
    Host,
    config::hash,
    error::{Error, Result, check, conflict_if, decode},
    personal, projects,
};
use rusqlite::params;
use rustix::fs::{FileType, fstat};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    env, io,
    os::{
        fd::{AsFd, OwnedFd},
        unix::net::UnixStream,
    },
    path::Path,
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{
        UnixStream as Socket,
        unix::pipe::{Receiver, Sender},
    },
};

const MAX_LINE: usize = 1024;
enum Pipe {
    Fifo(OwnedFd),
    Socket(Socket),
}

// Electron's child_process uses Unix socket pairs on some platforms. Reject
// terminals, redirected files and any socket with a named or network peer.
fn pipe(source: impl AsFd) -> Result<Pipe> {
    let fd = rustix::io::dup(source).map_err(|_| Error::Invalid)?;
    let info = fstat(&fd).map_err(|_| Error::Invalid)?;
    match FileType::from_raw_mode(info.st_mode) {
        FileType::Fifo => {
            #[cfg(target_os = "linux")]
            {
                use std::os::fd::AsRawFd;
                let path = std::fs::read_link(format!("/proc/self/fd/{}", fd.as_raw_fd()))
                    .map_err(|_| Error::Invalid)?;
                check(path == Path::new(&format!("pipe:[{}]", info.st_ino)))?;
            }
            #[cfg(not(target_os = "linux"))]
            check(info.st_nlink == 0)?;
            Ok(Pipe::Fifo(fd))
        }
        FileType::Socket => {
            let stream = UnixStream::from(fd);
            check(
                stream.local_addr().is_ok_and(|a| a.is_unnamed())
                    && stream.peer_addr().is_ok_and(|a| a.is_unnamed()),
            )?;
            stream.set_nonblocking(true).map_err(|_| Error::Invalid)?;
            Ok(Pipe::Socket(
                Socket::from_std(stream).map_err(|_| Error::Invalid)?,
            ))
        }
        _ => Err(Error::Invalid),
    }
}

pub struct Control {
    input: Box<dyn AsyncRead + Unpin + Send>,
    output: Box<dyn AsyncWrite + Unpin + Send>,
    pub owner: String,
}

impl Control {
    pub fn open(dir: &Path) -> Result<Self> {
        check(env::var("CHAT_LISTEN").as_deref() == Ok("127.0.0.1:4331"))?;
        check(!env::vars_os().any(|(name, _)| {
            name.as_encoded_bytes().starts_with(b"CHAT_")
                && name != "CHAT_WEB"
                && name != "CHAT_LISTEN"
        }))?;
        let root = env::var_os("CHAT_WEB").ok_or(Error::Invalid)?;
        let web = Path::new(&root);
        check(web.is_absolute())?;
        let web = web.canonicalize().map_err(|_| Error::Invalid)?;
        let data = dir.canonicalize().map_err(|_| Error::Invalid)?;
        check(!data.starts_with(&web) && !web.starts_with(&data))?;
        Ok(Self {
            input: match pipe(io::stdin())? {
                Pipe::Socket(s) => Box::new(s),
                Pipe::Fifo(fd) => {
                    Box::new(Receiver::from_owned_fd(fd).map_err(|_| Error::Invalid)?)
                }
            },
            output: match pipe(io::stdout())? {
                Pipe::Socket(s) => Box::new(s),
                Pipe::Fifo(fd) => Box::new(Sender::from_owned_fd(fd).map_err(|_| Error::Invalid)?),
            },
            owner: personal::session_key()?,
        })
    }

    async fn send(&mut self, value: Value) -> Result<()> {
        let mut frame = serde_json::to_vec(&value).map_err(|_| Error::Unavailable)?;
        frame.push(b'\n');
        tokio::time::timeout(Duration::from_secs(5), self.output.write_all(&frame))
            .await
            .map_err(|_| Error::Unavailable)?
            .map_err(|_| Error::Unavailable)
    }

    pub async fn ready(&mut self) -> Result<()> {
        let owner = std::mem::take(&mut self.owner);
        self.send(json!({"type":"ready","owner":owner})).await
    }

    pub async fn listen(mut self, host: &Host) -> Result<()> {
        let mut buffer = [0u8; MAX_LINE];
        let mut frame = Vec::with_capacity(MAX_LINE);
        loop {
            let n = self
                .input
                .read(&mut buffer)
                .await
                .map_err(|_| Error::Unavailable)?;
            if n == 0 {
                return Ok(());
            }
            for &byte in &buffer[..n] {
                if byte == b'\n' {
                    let reply = if frame.len() == MAX_LINE {
                        failure(Error::Invalid)
                    } else {
                        command(host, &frame).unwrap_or_else(failure)
                    };
                    frame.clear();
                    self.send(reply).await?;
                } else if frame.len() < MAX_LINE {
                    frame.push(byte);
                }
            }
            tokio::task::yield_now().await;
        }
    }
}

fn failure(error: Error) -> Value {
    let reason = match error {
        Error::Forbidden | Error::Missing => "project",
        Error::Invalid => "invalid",
        _ => "busy",
    };
    json!({"type":"error","reason":reason})
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, tag = "action", rename_all = "lowercase")]
enum Action {
    Enable {
        project: String,
        engines: Vec<String>,
    },
    Disable {},
}

pub(crate) fn command(host: &Host, frame: &[u8]) -> Result<Value> {
    check(host.policy.desktop && host.policy.personal_root.is_some())?;
    match decode(frame)? {
        Action::Disable {} => host.transaction(|db, now| {
            revoke(db, None, now)?;
            Ok(json!({"type":"disabled"}))
        }),
        Action::Enable { project, engines } => {
            check(engines == ["codex"] || engines == ["claude"] || engines == ["codex", "claude"])?;
            let worker = personal::session_key()?;
            host.transaction(|db, now| {
                if project != "VO" {
                    if !projects::valid_id(&project) {
                        return Err(Error::Forbidden);
                    }
                    projects::name(db, "owner", &project)?;
                }
                let busy: bool = db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM temp.vo_desktop_grant)
                      OR EXISTS(SELECT 1 FROM turns WHERE project=?1 AND lease IS NOT NULL)
                      OR EXISTS(SELECT 1 FROM nodes WHERE project=?1 AND instance<>?2 AND seen>?3)",
                    params![project, INSTANCE, now - 45_000],
                    |r| r.get(0),
                )?;
                conflict_if(busy)?;
                db.execute(
                    "INSERT INTO temp.vo_desktop_grant(slot,project,generation,credential,engines)
                     VALUES(1,?1,?2,?3,?4)",
                    params![
                        project,
                        uuid::Uuid::new_v4().to_string(),
                        hash(worker.as_bytes()),
                        json!(engines).to_string()
                    ],
                )?;
                Ok(json!({"type":"enabled","worker":worker}))
            })
        }
    }
}

#[cfg(test)]
#[path = "control_tests.rs"]
mod tests;
