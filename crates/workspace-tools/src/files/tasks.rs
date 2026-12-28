//! Two explicit, bounded observations of a local Git checkout. Files remain
//! private to this desktop profile. A digest binds each review to its receipt.
use super::*;
use crate::{Repository, git};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    os::unix::fs::MetadataExt,
};

const LIMIT: &str = "记录过大，请缩小任务范围";
const INVALID: &str = "本机任务记录不完整或已变化";
const RACE: &str = "采集期间文件发生变化，请重试";
const CONTENT: u64 = 4 * 1024 * 1024;
const TOTAL: u64 = 64 * 1024 * 1024;
const RETAIN: u64 = 4 * 1024 * 1024;
const RECORD: u64 = 28 * 1024 * 1024;
const PAGE: usize = 80;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    store: Repository,
    command: Command,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
enum Command {
    Begin {
        scope: String,
        slot: String,
        repository: Option<Repository>,
    },
    Finish {
        basis: Receipt,
        slot: String,
        repository: Option<Repository>,
    },
    Page {
        report: Receipt,
        page: usize,
    },
    Detail {
        report: Receipt,
        path: String,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    slot: String,
    digest: String,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    size: usize,
    digest: String,
    text: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Snapshot {
    scope: String,
    omitted: usize,
    entries: BTreeMap<String, Entry>,
}

#[derive(Serialize, Deserialize)]
struct Change {
    path: String,
    before: Option<Entry>,
    after: Option<Entry>,
}

impl Change {
    fn summary(&self) -> Value {
        let before = self.before.as_ref().map(|e| e.size);
        let after = self.after.as_ref().map(|e| e.size);
        let preview = self
            .before
            .iter()
            .chain(self.after.iter())
            .all(|entry| entry.text.is_some());
        json!({"path":self.path,"before":before,"after":after,"preview":preview})
    }
}

fn digest(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut value = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(&mut value, "{byte:02x}").expect("writing into a String cannot fail");
    }
    value
}

fn slot(name: &str) -> Result<&str, String> {
    if !name
        .strip_suffix(".task")
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
    {
        return Err(INVALID.into());
    }
    Ok(name)
}

fn directory_for(root: &Path, store: &Repository) -> Result<File, String> {
    let path = store.check().map_err(|_| INVALID)?;
    if path.starts_with(root) || root.starts_with(&path) {
        return Err(INVALID.into());
    }
    let handle = resolve(&path, ".", true)?;
    let m = fstat(&handle).map_err(|_| INVALID)?;
    if m.st_uid != rustix::process::geteuid().as_raw()
        || m.st_mode & 0o077 != 0
        || m.st_dev.to_string() != store.dev
        || m.st_ino.to_string() != store.ino
    {
        return Err(INVALID.into());
    }
    Ok(handle)
}

fn load<T: DeserializeOwned>(private: &File, receipt: &Receipt) -> Result<T, String> {
    let source = child(private, slot(&receipt.slot)?, false).map_err(|_| INVALID)?;
    let m = fstat(&source).map_err(|_| INVALID)?;
    if m.st_uid != rustix::process::geteuid().as_raw()
        || m.st_mode & 0o077 != 0
        || m.st_size as u64 > RECORD
    {
        return Err(INVALID.into());
    }
    let mut data = Vec::new();
    source
        .take(RECORD + 1)
        .read_to_end(&mut data)
        .map_err(|_| INVALID)?;
    if data.len() as u64 > RECORD || digest(&data) != receipt.digest {
        return Err(INVALID.into());
    }
    serde_json::from_slice(&data).map_err(|_| INVALID.into())
}

fn store(private: &File, name: &str, data: &impl Serialize) -> Result<String, String> {
    let bytes = serde_json::to_vec(data).map_err(|_| INVALID)?;
    if bytes.len() as u64 > RECORD {
        return Err(LIMIT.into());
    }
    let digest = digest(&bytes);
    let flags = OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC;
    let mut target = File::from(
        openat(private, slot(name)?, flags, Mode::RUSR | Mode::WUSR).map_err(|_| CANNOT_SAVE)?,
    );
    target
        .write_all(&bytes)
        .and_then(|_| target.sync_all())
        .map_err(|_| CANNOT_SAVE)?;
    let _ = private.sync_all();
    Ok(digest)
}

fn collect(root: &Path, repository: Option<Repository>, scope: String) -> Result<Snapshot, String> {
    let grant = repository.as_ref().map(Repository::check).transpose()?;
    let mut entries = BTreeMap::new();
    let mut remaining = TOTAL;
    let mut budget = RETAIN;
    let mut blocked = 0;
    let omitted = git::visit(root, grant.as_deref(), &scope, |path, file| {
        let first = file.metadata().map_err(|_| RACE)?;
        if first.len() > CONTENT || first.len() > remaining {
            return Err(LIMIT.into());
        }
        let mut bytes = Vec::new();
        file.take(first.len() + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| RACE)?;
        let last = resolve(root, path, false)
            .map_err(|_| RACE)?
            .metadata()
            .map_err(|_| RACE)?;
        let identity = |m: &std::fs::Metadata| {
            (
                m.dev(),
                m.ino(),
                m.len(),
                m.mtime(),
                m.mtime_nsec(),
                m.ctime(),
                m.ctime_nsec(),
            )
        };
        if bytes.len() as u64 != first.len() || identity(&first) != identity(&last) {
            return Err(RACE.into());
        }
        remaining -= first.len();
        let Ok(preview) = read(bytes.as_slice()) else {
            blocked += 1;
            return Ok(());
        };
        let text = if preview.binary || preview.truncated || first.len() > budget {
            None
        } else {
            budget -= first.len();
            Some(preview.text)
        };
        entries.insert(
            path.to_owned(),
            Entry {
                digest: digest(&bytes),
                size: bytes.len(),
                text,
            },
        );
        Ok(())
    })?;
    if let Some(repo) = repository {
        repo.check()?;
    }
    Ok(Snapshot {
        scope,
        omitted: omitted + blocked,
        entries,
    })
}

fn stats(snapshot: &Snapshot) -> Value {
    json!({"files":snapshot.entries.len(),"omitted":snapshot.omitted,
        "metadata":snapshot.entries.values().filter(|item| item.text.is_none()).count()})
}

fn compare(mut first: Snapshot, mut last: Snapshot) -> Vec<Change> {
    let paths: BTreeSet<String> = first
        .entries
        .keys()
        .chain(last.entries.keys())
        .cloned()
        .collect();
    paths
        .into_iter()
        .filter_map(|path| {
            let before = first.entries.remove(&path);
            let after = last.entries.remove(&path);
            if before.as_ref().map(|x| &x.digest) == after.as_ref().map(|x| &x.digest) {
                return None;
            }
            Some(Change {
                path,
                before,
                after,
            })
        })
        .collect()
}

pub fn run(root: &Path, req: Request) -> Result<Value, String> {
    let private = directory_for(root, &req.store)?;
    match req.command {
        Command::Begin {
            scope,
            slot,
            repository,
        } => {
            let snapshot = collect(root, repository, scope)?;
            let digest = store(&private, &slot, &snapshot)?;
            Ok(json!({"digest":digest,"counts":stats(&snapshot)}))
        }
        Command::Finish {
            basis,
            slot,
            repository,
        } => {
            let first: Snapshot = load(&private, &basis)?;
            let last = collect(root, repository, first.scope.clone())?;
            let counts = stats(&last);
            let changes = compare(first, last);
            let digest = store(&private, &slot, &changes)?;
            Ok(json!({"digest":digest,"counts":counts,"changes":changes.len()}))
        }
        Command::Page { report, page } => {
            let rows: Vec<Change> = load(&private, &report)?;
            let changes: Vec<Value> = rows
                .iter()
                .skip(page.saturating_mul(PAGE))
                .take(PAGE)
                .map(Change::summary)
                .collect();
            Ok(
                json!({"changes":changes,"total":rows.len(),"page":page,"pages":rows.len().div_ceil(PAGE)}),
            )
        }
        Command::Detail { report, path } => {
            if !allowed(&path) {
                return Err(DENIED.into());
            }
            let rows: Vec<Change> = load(&private, &report)?;
            let row = rows.into_iter().find(|x| x.path == path).ok_or(INVALID)?;
            serde_json::to_value(row).map_err(|_| INVALID.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{PermissionsExt, symlink},
        process::Command,
    };

    #[test]
    fn persisted_receipts_reject_substitution_and_untrusted_directory_modes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap();
        let root = path.join("project");
        let vault = path.join("data");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&vault).unwrap();
        let meta = fs::metadata(&vault).unwrap();
        let binding = Repository {
            path: vault.clone(),
            dev: meta.dev().to_string(),
            ino: meta.ino().to_string(),
        };
        fs::set_permissions(&vault, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(directory_for(&root, &binding).is_err());
        fs::set_permissions(&vault, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(directory_for(&path, &binding).is_err());
        let private = directory_for(&root, &binding).unwrap();
        let name = "a".repeat(64) + ".task";
        let value = json!({"paths":["demo"]});
        assert!(store(&private, "../other", &value).is_err());
        let digest = store(&private, &name, &value).unwrap();
        assert!(store(&private, &name, &value).is_err());
        let receipt = Receipt {
            slot: name.clone(),
            digest,
        };
        assert_eq!(load::<Value>(&private, &receipt).unwrap(), value);
        let stored = vault.join(&name);
        assert_eq!(fs::metadata(&stored).unwrap().mode() & 0o777, 0o600);
        fs::write(&stored, b"{}").unwrap();
        assert!(load::<Value>(&private, &receipt).is_err());
        fs::rename(&stored, vault.join("moved")).unwrap();
        symlink("moved", &stored).unwrap();
        assert!(load::<Value>(&private, &receipt).is_err());
    }

    #[test]
    fn capture_ignores_unsafe_paths_compares_current_bytes_and_refuses_oversize_inputs() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap();
        let git = |args: &[&str]| {
            assert!(
                Command::new("/usr/bin/git")
                    .current_dir(&path)
                    .env_clear()
                    .env("PATH", "/usr/bin:/bin")
                    .env("GIT_CONFIG_NOSYSTEM", "1")
                    .env("GIT_CONFIG_GLOBAL", "/dev/null")
                    .args(args)
                    .status()
                    .unwrap()
                    .success()
            )
        };
        git(&["init", "-q", "-b", "main"]);
        let root = path.join("example");
        fs::create_dir(&root).unwrap();
        fs::write(path.join(".gitignore"), "ignored.txt\n").unwrap();
        fs::write(path.join("outside.txt"), "unrelated").unwrap();
        for name in ["plain", "ignored.txt", ".env", "private.key", "deleted"] {
            fs::write(root.join(name), "initial").unwrap();
        }
        fs::write(root.join("blocked"), "-----BEGIN EXAMPLE PRIVATE KEY-----").unwrap();
        symlink("plain", root.join("alias")).unwrap();
        git(&["add", "example/plain", "example/deleted"]);
        fs::write(root.join("plain"), "dirty").unwrap();
        let before = collect(&path, None, "example".into()).unwrap();
        assert_eq!(before.entries.len(), 2);
        assert!(before.omitted >= 4);
        fs::write(root.join("plain"), "different").unwrap();
        git(&["add", "example/plain"]);
        fs::remove_file(root.join("deleted")).unwrap();
        fs::write(root.join("binary"), b"binary\0").unwrap();
        fs::write(root.join("large"), vec![b'x'; MAX_FILE + 1]).unwrap();
        let after = collect(&path, None, "example".into()).unwrap();
        let rows = compare(before, after);
        assert_eq!(rows.len(), 4);
        for row in &rows[..2] {
            assert!(row.after.is_none() || row.after.as_ref().unwrap().text.is_none());
        }
        assert_eq!(rows[0].summary()["preview"], false);
        assert_eq!(rows[1].summary()["after"], Value::Null);
        assert_eq!(rows[2].summary()["preview"], false);
        assert_eq!(
            rows[3].before.as_ref().unwrap().text.as_deref(),
            Some("dirty")
        );
        assert_eq!(
            rows[3].after.as_ref().unwrap().text.as_deref(),
            Some("different")
        );
        fs::write(root.join("large"), vec![0; CONTENT as usize + 1]).unwrap();
        assert_eq!(collect(&path, None, "example".into()).err().unwrap(), LIMIT);
        assert!(collect(&path, None, "../bad".into()).is_err());
    }
}
