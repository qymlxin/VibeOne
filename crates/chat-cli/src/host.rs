use crate::{INVALID, Result};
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
const NETWORK: &str = "Host unavailable or interrupted. Check the loopback address.";
const RESPONSE: &str = "Unexpected or oversized Host response.";
const ORIGIN: &str = "Use http://127.0.0.1:PORT or http://[::1]:PORT.";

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

fn credential(path: &Path) -> Result<HeaderValue> {
    let parent = path.parent().ok_or(PRIVATE)?;
    let name = path.file_name().ok_or(PRIVATE)?;
    if !path.is_absolute() || name == "node.key" {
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
    if !m.is_file() || m.nlink() != 1 || m.len() > 4097 {
        return Err(PRIVATE);
    }
    let mut text = String::new();
    file.take(4098)
        .read_to_string(&mut text)
        .map_err(|_| PRIVATE)?;
    let key = text.strip_suffix('\n').unwrap_or(&text);
    if !(32..=4096).contains(&key.len()) || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(PRIVATE);
    }
    let mut auth = HeaderValue::from_str(&format!("Bearer {key}")).map_err(|_| PRIVATE)?;
    auth.set_sensitive(true);
    Ok(auth)
}

pub struct Host {
    addr: SocketAddr,
    auth: HeaderValue,
}

impl Host {
    pub fn load() -> Result<Self> {
        let origin = env::var_os("CHAT_ORIGIN").unwrap_or_else(|| "http://127.0.0.1:4320".into());
        Ok(Self {
            addr: address(origin.to_str().ok_or(ORIGIN)?)?,
            auth: credential(Path::new(&env::var_os("CHAT_KEY_FILE").ok_or(PRIVATE)?))?,
        })
    }
    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        self.request(path, None).await
    }
    pub async fn request<T: DeserializeOwned>(
        &self,
        path: &str,
        post: Option<(Uuid, &[u8])>,
    ) -> Result<T> {
        timeout(Duration::from_secs(12), async {
            let mut req = Request::builder()
                .uri(path)
                .header("Host", self.addr.to_string())
                .header("Origin", format!("http://{}", self.addr))
                .header("Authorization", self.auth.clone())
                .header("Connection", "close");
            let body = if let Some((key, bytes)) = post {
                req = req
                    .method("POST")
                    .header("Idempotency-Key", key.to_string())
                    .header("Content-Type", "application/json");
                Bytes::copy_from_slice(bytes)
            } else {
                Bytes::new()
            };
            let req = req.body(Full::new(body)).map_err(|_| INVALID)?;
            let io = TcpStream::connect(self.addr).await.map_err(|_| NETWORK)?;
            let (mut client, conn) = http1::handshake(TokioIo::new(io))
                .await
                .map_err(|_| NETWORK)?;
            tokio::spawn(conn);
            let response = client.send_request(req).await.map_err(|_| NETWORK)?;
            match response.status().as_u16() {
                200 => {}
                301..=399 => return Err("Host redirect refused."),
                401 | 403 => return Err("Access denied. Check your user key and project role."),
                404 => return Err("Project or conversation unavailable."),
                409 => return Err("Conflict. Check the queue, conversation or retry UUID."),
                429 => return Err("Host busy. Retry later."),
                _ => return Err("Host rejected the request."),
            }
            let bytes = Limited::new(response.into_body(), 16 * 1024 * 1024)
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
