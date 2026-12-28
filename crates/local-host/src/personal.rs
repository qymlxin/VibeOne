//! Explicit private directories never inherit environment credentials.
use crate::{
    config::Policy,
    error::{Error, Result, check},
};
use rustix::{
    fs::{AtFlags, Mode, OFlags, open, openat, unlinkat},
    process::geteuid,
};
use std::{
    fs::{self, File, Metadata},
    io::{Read, Write},
    net::SocketAddr,
    os::unix::fs::{DirBuilderExt, MetadataExt},
    path::{Path, PathBuf},
};

const CONFIG: &str = r#"{
  "users": [{"id":"owner","name":"本地用户","key":"CHAT_OWNER"}],
  "projects": [{
    "id":"VO","name":"个人工作区",
    "members":[{"id":"owner","role":"admin"}],
    "runnerKey":"CHAT_NODE"
  }]
}
"#;

fn directory(path: &Path) -> Result<PathBuf> {
    let base = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    Ok(base
        .canonicalize()
        .map_err(|_| Error::Invalid)?
        .join(path.file_name().ok_or(Error::Invalid)?))
}
fn owned(meta: &Metadata, mode: u32) -> bool {
    meta.uid() == geteuid().as_raw() && meta.mode() & 0o7777 == mode
}
fn dir_handle(path: &Path) -> Result<File> {
    let handle = File::from(
        open(
            path,
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC | OFlags::DIRECTORY,
            Mode::empty(),
        )
        .map_err(|_| Error::Invalid)?,
    );
    check(owned(
        &handle.metadata().map_err(|_| Error::Invalid)?,
        0o700,
    ))?;
    Ok(handle)
}
fn valid_file(meta: &Metadata) -> bool {
    meta.is_file() && meta.nlink() == 1 && owned(meta, 0o600)
}
fn fresh_key() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| Error::Unavailable)?;
    let mut token = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    token.push('\n');
    Ok(token)
}

pub fn init(path: &Path) -> Result<()> {
    let dir = directory(path)?;
    let owner = fresh_key()?;
    let node = fresh_key()?;
    check(owner != node)?;
    // mkdir wins exactly once. Never fall back to an existing directory.
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&dir)
        .map_err(|_| Error::Conflict)?;
    let root = dir_handle(&dir)?;
    let mut created = Vec::new();
    let result = (|| {
        // Publish the configuration last. An interrupted initialization cannot serve.
        for (name, data) in [
            ("owner.key", owner.as_str()),
            ("node.key", node.as_str()),
            ("host.json", CONFIG),
        ] {
            let fd = openat(
                &root,
                name,
                OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::RUSR | Mode::WUSR,
            )
            .map_err(|_| Error::Unavailable)?;
            created.push(name);
            let mut file = File::from(fd);
            check(valid_file(&file.metadata().map_err(|_| Error::Invalid)?))?;
            file.write_all(data.as_bytes())
                .and_then(|_| file.sync_all())
                .map_err(|_| Error::Unavailable)?;
        }
        Ok(())
    })();
    if result.is_err() {
        for name in created {
            let _ = unlinkat(&root, name, AtFlags::empty());
        }
        let _ = fs::remove_dir(&dir);
    }
    result
}

fn read(root: &File, name: &str, limit: u64) -> Result<String> {
    let file = File::from(
        openat(
            root,
            name,
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
        )
        .map_err(|_| Error::Invalid)?,
    );
    let meta = file.metadata().map_err(|_| Error::Invalid)?;
    check(valid_file(&meta) && meta.len() <= limit)?;
    let mut text = String::new();
    file.take(limit + 1)
        .read_to_string(&mut text)
        .map_err(|_| Error::Invalid)?;
    check(text.len() as u64 <= limit)?;
    if text.ends_with('\n') {
        text.pop();
    }
    Ok(text)
}

pub fn load(path: &Path, origin: String, listen: SocketAddr) -> Result<(Policy, PathBuf)> {
    let dir = directory(path)?;
    let root = dir_handle(&dir)?;
    let config = read(&root, "host.json", 2 << 20)?;
    let owner = read(&root, "owner.key", 4097)?;
    let node = read(&root, "node.key", 4097)?;
    let mut policy = Policy::load(config.as_bytes(), origin, listen, |k| match k {
        "CHAT_OWNER" => Some(owner.clone()),
        "CHAT_NODE" => Some(node.clone()),
        _ => None,
    })?;
    check(policy.personal())?;
    for name in [
        "chat.sqlite",
        "chat.sqlite-wal",
        "chat.sqlite-shm",
        "chat.sqlite-journal",
    ] {
        match dir.join(name).symlink_metadata() {
            Ok(meta) => check(valid_file(&meta))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err(Error::Invalid),
        }
    }
    policy.personal_root = Some(root);
    Ok((policy, dir.join("chat.sqlite")))
}

// A prepared key belongs to exactly one project registration. A failed
// database transaction removes the new file; no existing file is replaced.
pub struct PreparedKey<'a> {
    root: &'a File,
    name: String,
    pub digest: [u8; 32],
    published: bool,
}
impl PreparedKey<'_> {
    pub fn publish(mut self) {
        self.published = true;
    }
}
impl Drop for PreparedKey<'_> {
    fn drop(&mut self) {
        if !self.published {
            let _ = unlinkat(self.root, self.name.as_str(), AtFlags::empty());
        }
    }
}

pub fn prepare_key<'a>(root: &'a File, id: &str) -> Result<PreparedKey<'a>> {
    check(crate::projects::valid_id(id))?;
    check(owned(&root.metadata().map_err(|_| Error::Invalid)?, 0o700))?;
    let name = format!("node.{id}.key");
    let raw = fresh_key()?;
    let digest = crate::config::hash(raw.trim_end().as_bytes());
    let fd = openat(
        root,
        name.as_str(),
        OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::RUSR | Mode::WUSR,
    )
    .map_err(|_| Error::Unavailable)?;
    let key = PreparedKey {
        root,
        name,
        digest,
        published: false,
    };
    let mut file = File::from(fd);
    check(valid_file(&file.metadata().map_err(|_| Error::Invalid)?))?;
    file.write_all(raw.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|_| Error::Unavailable)?;
    rustix::fs::fsync(root).map_err(|_| Error::Unavailable)?;
    Ok(key)
}

pub fn check_node_key(root: &File, id: &str, credential: &[u8; 32]) -> Result<()> {
    if crate::projects::valid_id(id)
        && root.metadata().is_ok_and(|m| owned(&m, 0o700))
        && read(root, &format!("node.{id}.key"), 65)
            .is_ok_and(|text| crate::config::hash(text.as_bytes()) == *credential)
    {
        Ok(())
    } else {
        Err(Error::Unauthorized)
    }
}
