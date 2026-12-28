mod tls;
use crate::{INVALID, Result, catalog};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{Request, body::Bytes, client::conn::http1, header::HeaderValue};
use hyper_util::rt::TokioIo;
use rustix::{
    fs::{Mode, OFlags, open, openat},
    process::geteuid,
};
use serde::de::DeserializeOwned;
use std::{
    env, fs::File, io::Read, net::SocketAddr, os::unix::fs::MetadataExt, path::Path, time::Duration,
};
use tokio::{net::TcpStream, time::timeout};
use uuid::Uuid;

const PRIVATE: &str = "Set CHAT_KEY_FILE to a private human key (directory 0700, file 0600).";
const NETWORK: &str = "Host unavailable or interrupted. Check the configured origin.";
const RESPONSE: &str = "Unexpected or oversized Host response.";
const ORIGIN: &str = "Use numeric loopback HTTP with a port or an exact HTTPS server origin.";

pub(crate) fn uncertain(error: &str) -> bool {
    matches!(error, NETWORK | RESPONSE)
}
fn address(origin: &str) -> Result<SocketAddr> {
    let addr: SocketAddr = origin
        .strip_prefix("http://")
        .ok_or(ORIGIN)?
        .parse()
        .map_err(|_| ORIGIN)?;
    if addr.port() == 0 || !addr.ip().is_loopback() || origin != format!("http://{addr}") {
        return Err(ORIGIN);
    }
    Ok(addr)
}

fn private_file(path: &Path, max: u64) -> Result<String> {
    let parent = path.parent().ok_or(PRIVATE)?;
    let name = path.file_name().ok_or(PRIVATE)?;
    let basename = name.as_encoded_bytes().to_ascii_lowercase();
    if !path.is_absolute() || (basename.starts_with(b"node.") && basename.ends_with(b".key")) {
        return Err(PRIVATE);
    }
    let flags =
        OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::NOCTTY;
    let dir =
        File::from(open(parent, flags | OFlags::DIRECTORY, Mode::empty()).map_err(|_| PRIVATE)?);
    let owned = |f: &File, mode| {
        let m = f.metadata().map_err(|_| PRIVATE)?;
        if m.uid() != geteuid().as_raw() || m.mode() & 0o7777 != mode {
            return Err(PRIVATE);
        }
        Ok(m)
    };
    owned(&dir, 0o700)?;
    let file = File::from(openat(&dir, name, flags, Mode::empty()).map_err(|_| PRIVATE)?);
    let m = owned(&file, 0o600)?;
    if !m.is_file() || m.nlink() != 1 || m.len() > max {
        return Err(PRIVATE);
    }
    let mut text = String::new();
    file.take(max + 1)
        .read_to_string(&mut text)
        .map_err(|_| PRIVATE)?;
    if text.len() as u64 > max {
        return Err(PRIVATE);
    }
    Ok(text)
}

fn credential(path: &Path) -> Result<HeaderValue> {
    let text = private_file(path, 4097)?;
    // A compact server profile can itself contain only printable ASCII.
    // Never treat the entire profile as a local bearer key.
    if text.starts_with('{') {
        return Err(PRIVATE);
    }
    bearer(text.strip_suffix('\n').unwrap_or(&text))
}

fn bearer(key: &str) -> Result<HeaderValue> {
    if !(32..=4096).contains(&key.len()) || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(PRIVATE);
    }
    let mut auth = HeaderValue::from_str(&format!("Bearer {key}")).map_err(|_| PRIVATE)?;
    auth.set_sensitive(true);
    Ok(auth)
}

enum Endpoint {
    Local(SocketAddr),
    Server(tls::Server),
}

enum Operation<'a> {
    Get,
    Lookup(&'a [u8]),
    Command(Uuid, &'a [u8]),
}

pub struct Host {
    origin: String,
    endpoint: Endpoint,
    auth: HeaderValue,
}

async fn exchange<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static>(
    io: S,
    req: Request<Full<Bytes>>,
) -> Result<hyper::Response<hyper::body::Incoming>> {
    let (mut client, conn) = http1::handshake(TokioIo::new(io))
        .await
        .map_err(|_| NETWORK)?;
    tokio::spawn(conn);
    client.send_request(req).await.map_err(|_| NETWORK)
}

impl Host {
    pub fn load() -> Result<Self> {
        let origin = env::var_os("CHAT_ORIGIN")
            .unwrap_or_else(|| "http://127.0.0.1:4320".into())
            .into_string()
            .map_err(|_| ORIGIN)?;
        let (endpoint, auth) = match (
            env::var_os("CHAT_KEY_FILE"),
            env::var_os("CHAT_SERVER_FILE"),
        ) {
            (Some(path), None) if !origin.starts_with("https://") => (
                Endpoint::Local(address(&origin)?),
                credential(Path::new(&path))?,
            ),
            (None, Some(path)) if origin.starts_with("https://") => {
                let (server, auth) = tls::Server::load(&origin, Path::new(&path))?;
                (Endpoint::Server(server), auth)
            }
            (None, None) if !origin.starts_with("https://") => return Err(PRIVATE),
            _ => return Err(tls::PROFILE),
        };
        Ok(Self {
            origin,
            endpoint,
            auth,
        })
    }
    pub fn origin(&self) -> &str {
        &self.origin
    }
    pub fn local(&self) -> bool {
        matches!(self.endpoint, Endpoint::Local(_))
    }
    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        self.request(path, Operation::Get).await
    }
    pub async fn command<T: DeserializeOwned>(
        &self,
        path: &str,
        key: Uuid,
        bytes: &[u8],
    ) -> Result<T> {
        self.request(path, Operation::Command(key, bytes)).await
    }
    pub async fn lookup<T: DeserializeOwned>(&self, base: &str, bytes: &[u8]) -> Result<T> {
        self.request(&format!("{base}/lookup"), Operation::Lookup(bytes))
            .await
    }
    async fn request<T: DeserializeOwned>(&self, path: &str, op: Operation<'_>) -> Result<T> {
        timeout(Duration::from_secs(12), async {
            let public = path == catalog::PATH && matches!(op, Operation::Get);
            let mut req = Request::builder()
                .uri(path)
                .header("Host", self.origin.split_once("://").ok_or(ORIGIN)?.1)
                .header("Origin", &self.origin)
                .header("Connection", "close");
            if path.starts_with("/v1/") {
                req = req.header("Authorization", self.auth.clone());
            } else if !public {
                return Err(INVALID);
            }
            let body = match op {
                Operation::Get => Bytes::new(),
                Operation::Lookup(bytes) | Operation::Command(_, bytes) => {
                    req = req
                        .method("POST")
                        .header("Content-Type", "application/json");
                    if let Operation::Command(key, _) = op {
                        req = req.header("Idempotency-Key", key.to_string());
                    }
                    Bytes::copy_from_slice(bytes)
                }
            };
            let req = req.body(Full::new(body)).map_err(|_| INVALID)?;
            let response = match &self.endpoint {
                Endpoint::Local(addr) => {
                    exchange(TcpStream::connect(addr).await.map_err(|_| NETWORK)?, req).await?
                }
                Endpoint::Server(server) => exchange(server.connect().await?, req).await?,
            };
            match response.status().as_u16() {
                200 => {}
                301..=399 => return Err("Host redirect refused."),
                401 | 403 => return Err("Access denied. Check your user key and project role."),
                404 if public => return Err(catalog::MISSING),
                404 => return Err("Project or conversation unavailable."),
                409 => return Err("Conflict. Check the queue, conversation or retry UUID."),
                429 => return Err("Host busy. Retry later."),
                _ => return Err("Host rejected the request."),
            }
            let limit = if public {
                1 << 20
            } else if matches!(op, Operation::Lookup(_)) {
                128 << 10
            } else {
                16 << 20
            };
            let bytes = Limited::new(response.into_body(), limit)
                .collect()
                .await
                .map_err(|_| RESPONSE)?
                .to_bytes();
            serde_json::from_slice(&bytes).map_err(|_| RESPONSE)
        })
        .await
        .map_err(|_| NETWORK)?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs::{self, Permissions},
        os::unix::fs::{PermissionsExt, symlink},
    };

    #[test]
    fn only_explicit_numeric_loopback() {
        assert!(address("http://[::1]:4320").is_ok());
        for origin in [
            "http://localhost:1234",
            "http://192.0.2.4:4320",
            "http://127.0.0.1:0",
            "http://127.0.0.1:42/",
            "http://foo@127.0.0.1:42",
        ] {
            assert!(address(origin).is_err());
        }
    }
    #[test]
    fn private_human_key_only() {
        let dir = tempfile::tempdir().unwrap();
        fs::set_permissions(dir.path(), Permissions::from_mode(0o700)).unwrap();
        let path = dir.path().join("owner.key");
        fs::write(&path, format!("{}\n", Uuid::new_v4())).unwrap();
        fs::set_permissions(&path, Permissions::from_mode(0o600)).unwrap();
        assert!(credential(&path).unwrap().is_sensitive());
        for reserved in [
            "node.key",
            "node.P0123456789abcdef0123456789abcdef.key",
            "NODE.Sample.KEY",
        ] {
            let p = dir.path().join(reserved);
            fs::write(&p, Uuid::new_v4().to_string()).unwrap();
            fs::set_permissions(&p, Permissions::from_mode(0o600)).unwrap();
            assert!(credential(&p).is_err());
        }
        let profile = dir.path().join("server.json");
        fs::write(
            &profile,
            r#"{"origin":"https://example.invalid","key":"fixture-only"}"#,
        )
        .unwrap();
        fs::set_permissions(&profile, Permissions::from_mode(0o600)).unwrap();
        assert!(credential(&profile).is_err());
        let link = dir.path().join("alias");
        symlink(&path, &link).unwrap();
        assert!(credential(&link).is_err());
        fs::set_permissions(&path, Permissions::from_mode(0o644)).unwrap();
        assert!(credential(&path).is_err());
        fs::set_permissions(&path, Permissions::from_mode(0o600)).unwrap();
        fs::hard_link(&path, dir.path().join("copy")).unwrap();
        assert!(credential(&path).is_err());
    }
}
