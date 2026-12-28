//! Confirmed operations distinct from replacing an existing working file.
use super::*;
use rustix::fs::{RenameFlags, renameat_with};
use serde::{Deserialize, Serialize};

const TAKEN: &str = "目标已存在，未覆盖任何文件";
const NO_MOVE: &str = "无法安全移动文件，请检查本机权限、磁盘空间和文件系统";

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Identity {
    dev: String,
    ino: String,
}

impl Identity {
    fn get(file: &File) -> Result<Self, String> {
        let meta = fstat(file).map_err(|_| DENIED)?;
        Ok(Self {
            dev: meta.st_dev.to_string(),
            ino: meta.st_ino.to_string(),
        })
    }

    fn check(&self, file: &File) -> Result<(), String> {
        if Self::get(file)? != *self {
            return Err(CONFLICT.into());
        }
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Plan {
        path: String,
        text: String,
    },
    Create {
        path: String,
        text: String,
        parent: Identity,
    },
    Review {
        path: String,
        original: String,
    },
    Trash {
        path: String,
        original: String,
        source: Identity,
        store: Store,
    },
    Inspect {
        path: String,
        source: Identity,
        store: Store,
    },
    Recover {
        path: String,
        original: String,
        parent: Identity,
        source: Identity,
        store: Store,
    },
}

pub fn run(root: &Path, req: Request) -> Result<Value, String> {
    match req {
        Request::Plan { path, text } => create(root, &path, &text, None),
        Request::Create { path, text, parent } => create(root, &path, &text, Some(&parent)),
        Request::Review { path, original } => {
            write_target(root, &path)?;
            let file = resolve(root, &path, false)?;
            editable(&file, &original)?;
            Ok(json!({"source":Identity::get(&file)?,"size":original.len()}))
        }
        Request::Trash {
            path,
            original,
            source,
            store,
        } => trash(root, &path, &original, &source, &store),
        Request::Inspect {
            path,
            source,
            store,
        } => recover(root, &path, &source, &store, None),
        Request::Recover {
            path,
            original,
            parent,
            source,
            store,
        } => recover(root, &path, &source, &store, Some((&original, &parent))),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Store {
    path: std::path::PathBuf,
    dev: String,
    ino: String,
    slot: String,
}

impl Store {
    fn open(&self, root: &Path) -> Result<File, String> {
        if self.path.starts_with(root)
            || root.starts_with(&self.path)
            || !self
                .slot
                .strip_suffix(".held")
                .is_some_and(|name| name.len() == 64 && name.bytes().all(|b| b.is_ascii_hexdigit()))
        {
            return Err(DENIED.into());
        }
        let path = crate::root(self.path.clone(), &self.dev, &self.ino)?;
        let handle = resolve(&path, ".", true)?;
        let meta = fstat(&handle).map_err(|_| DENIED)?;
        if meta.st_uid != rustix::process::geteuid().as_raw()
            || meta.st_mode & 0o077 != 0
            || meta.st_dev.to_string() != self.dev
            || meta.st_ino.to_string() != self.ino
        {
            return Err(DENIED.into());
        }
        if fstat(resolve(root, ".", true)?).map_err(|_| DENIED)?.st_dev != meta.st_dev {
            return Err("工作目录与本机恢复区不在同一磁盘，无法安全移动".into());
        }
        Ok(handle)
    }
}

fn trash(
    root: &Path,
    path: &str,
    original: &str,
    source: &Identity,
    store: &Store,
) -> Result<Value, String> {
    let (dir, name) = write_target(root, path)?;
    let parent = resolve(root, dir, true)?;
    let private = store.open(root)?;
    let _project_lock = DirectoryLock::acquire(&parent)?;
    let _private_lock = DirectoryLock::acquire(&private)?;
    let source_file = child(&parent, name, false).map_err(|_| DENIED)?;
    source.check(&source_file)?;
    editable(&source_file, original)?;
    source.check(&resolve(root, path, false)?)?;
    transfer(&parent, name, &private, &store.slot)?;
    Ok(json!({"path":path}))
}

fn recover(
    root: &Path,
    path: &str,
    source: &Identity,
    store: &Store,
    reviewed: Option<(&str, &Identity)>,
) -> Result<Value, String> {
    let (dir, name) = write_target(root, path)?;
    let parent = resolve(root, dir, true)?;
    let private = store.open(root)?;
    let _project_lock = DirectoryLock::acquire(&parent)?;
    let _private_lock = DirectoryLock::acquire(&private)?;
    vacant(&parent, name)?;
    let file = child(&private, &store.slot, false).map_err(|_| DENIED)?;
    source.check(&file)?;
    let Some((original, id)) = reviewed else {
        let preview = read(&file).map_err(|_| DENIED)?;
        if preview.truncated || preview.binary {
            return Err(INVALID_TEXT.into());
        }
        return Ok(json!({"parent":Identity::get(&parent)?,"original":preview.text}));
    };
    editable(&file, original)?;
    id.check(&parent)?;
    id.check(&resolve(root, dir, true)?)?;
    source.check(&child(&private, &store.slot, false).map_err(|_| DENIED)?)?;
    transfer(&private, &store.slot, &parent, name)?;
    Ok(json!({"path":path}))
}

fn vacant(parent: &File, name: &str) -> Result<(), String> {
    match statat(parent, name, AtFlags::SYMLINK_NOFOLLOW) {
        Err(rustix::io::Errno::NOENT) => Ok(()),
        Ok(_) => Err(TAKEN.into()),
        Err(_) => Err(DENIED.into()),
    }
}

// No fallback to copying or ordinary rename. The destination may appear
// between any preparatory check and this system call.
fn transfer(from: &File, source: &str, to: &File, target: &str) -> Result<(), String> {
    match renameat_with(from, source, to, target, RenameFlags::NOREPLACE) {
        Ok(()) => {
            let _ = to.sync_all();
            let _ = from.sync_all();
            Ok(())
        }
        Err(rustix::io::Errno::EXIST) => Err(TAKEN.into()),
        Err(_) => Err(NO_MOVE.into()),
    }
}

fn create(
    root: &Path,
    path: &str,
    text: &str,
    expected: Option<&Identity>,
) -> Result<Value, String> {
    let (dir, name) = write_target(root, path)?;
    valid_text(text)?;
    let parent = resolve(root, dir, true)?;
    let _lock = DirectoryLock::acquire(&parent)?;
    vacant(&parent, name)?;
    let Some(id) = expected else {
        return Ok(json!({"parent":Identity::get(&parent)?,"path":path,"size":text.len()}));
    };
    id.check(&parent)?;
    let mut tmp = Replacement::create(&parent)?;
    let first = fstat(&tmp.file).map_err(|_| CANNOT_SAVE)?;
    tmp.prepare(&first, text)?;
    id.check(&resolve(root, dir, true)?)?;
    let last = fstat(&tmp.file).map_err(|_| CANNOT_SAVE)?;
    if !tmp.still_ours() || last.st_nlink != 1 || last.st_mode & 0o7777 != 0o600 {
        return Err(CONFLICT.into());
    }
    transfer(&parent, &tmp.name, &parent, name)?;
    tmp.name.clear();
    Ok(json!({"path":path,"size":text.len()}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{PermissionsExt, symlink},
    };

    #[test]
    fn recovery_preserves_identity_and_refuses_links_or_substitution() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let root = base.join("project");
        let private = base.join("vault");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&private).unwrap();
        fs::set_permissions(&private, fs::Permissions::from_mode(0o700)).unwrap();
        let path = root.join("work.txt");
        fs::write(&path, "before").unwrap();
        let source = Identity::get(&File::open(&path).unwrap()).unwrap();
        let id = Identity::get(&File::open(&private).unwrap()).unwrap();
        let mut store = Store {
            path: private.clone(),
            dev: id.dev,
            ino: id.ino,
            slot: "../bad.held".to_owned(),
        };
        assert!(trash(&root, "work.txt", "before", &source, &store).is_err());
        store.slot = "a".repeat(64) + ".held";
        let slot = private.join(&store.slot);
        fs::set_permissions(&private, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(trash(&root, "work.txt", "before", &source, &store).is_err());
        fs::set_permissions(&private, fs::Permissions::from_mode(0o700)).unwrap();
        symlink("broken", &slot).unwrap();
        assert_eq!(
            trash(&root, "work.txt", "before", &source, &store).unwrap_err(),
            TAKEN
        );
        fs::remove_file(&slot).unwrap();
        assert!(trash(&root, "work.txt", "wrong", &source, &store).is_err());
        trash(&root, "work.txt", "before", &source, &store).unwrap();
        assert!(!path.exists());
        assert_eq!(fs::read_to_string(&slot).unwrap(), "before");
        let parent = Identity::get(&File::open(&root).unwrap()).unwrap();
        let restore = || {
            recover(
                &root,
                "work.txt",
                &source,
                &store,
                Some(("before", &parent)),
            )
        };
        fs::write(&path, "collision").unwrap();
        assert_eq!(restore().unwrap_err(), TAKEN);
        assert_eq!(fs::read_to_string(&path).unwrap(), "collision");
        fs::remove_file(&path).unwrap();
        let backup = private.join("moved");
        fs::rename(&slot, &backup).unwrap();
        fs::write(&slot, "before").unwrap();
        assert_eq!(restore().unwrap_err(), CONFLICT);
        fs::rename(&backup, &slot).unwrap();
        fs::write(&slot, "other").unwrap();
        assert_eq!(restore().unwrap_err(), CONFLICT);
        fs::write(&slot, "before").unwrap();
        restore().unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "before");
        assert!(!slot.exists());
        source.check(&File::open(path).unwrap()).unwrap();
    }

    #[test]
    fn private_creation_never_replaces_or_follows_entries() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let parent = Identity::get(&File::open(root).unwrap()).unwrap();
        let new = |path: &str, text: &str| create(root, path, text, Some(&parent));
        for path in [
            "../outside",
            ".env",
            "dir.git",
            "bad//file",
            "db",
            "/tmp/missing",
        ] {
            assert!(new(path, "x").is_err());
        }
        assert!(new("zero", "\0").is_err());
        assert!(new("huge", &"a".repeat(MAX_FILE + 1)).is_err());
        assert!(create(root, "新建.txt", "文本\n", None).is_ok());
        let path = root.join("新建.txt");
        assert!(!path.exists());
        assert_eq!(new("新建.txt", "文本\n").unwrap()["size"], 7);
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert!(new("新建.txt", "replace").is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "文本\n");
        symlink("broken", root.join("alias")).unwrap();
        assert_eq!(new("alias", "x").unwrap_err(), TAKEN);
        assert!(root.join("alias").is_symlink());
    }

    #[test]
    fn changed_parent_and_late_collision_do_not_publish() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("src")).unwrap();
        let old = Identity::get(&resolve(root, "src", true).unwrap()).unwrap();
        fs::rename(root.join("src"), root.join("moved")).unwrap();
        fs::create_dir(root.join("src")).unwrap();
        assert_eq!(
            create(root, "src/demo", "new", Some(&old)).unwrap_err(),
            CONFLICT
        );
        let folder = resolve(root, "src", true).unwrap();
        fs::write(root.join("src/original"), "original").unwrap();
        fs::write(root.join("src/demo"), "external").unwrap();
        assert_eq!(
            transfer(&folder, "original", &folder, "demo").unwrap_err(),
            TAKEN
        );
        assert_eq!(
            fs::read_to_string(root.join("src/original")).unwrap(),
            "original"
        );
        assert_eq!(
            fs::read_to_string(root.join("src/demo")).unwrap(),
            "external"
        );
    }
}
