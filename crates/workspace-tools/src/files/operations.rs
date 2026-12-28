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
}

pub fn run(root: &Path, req: Request) -> Result<Value, String> {
    match req {
        Request::Plan { path, text } => create(root, &path, &text, None),
        Request::Create { path, text, parent } => create(root, &path, &text, Some(&parent)),
    }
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
