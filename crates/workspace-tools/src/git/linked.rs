//! Resolve only Git's standard checkout layouts after a separate metadata
//! grant. A marker in a checkout is never itself permission to open a path.
use super::{Repo, UNAVAILABLE, UNSUPPORTED, allowed, child, lookup, metadata, records};
use std::{
    fs::{self, File},
    io::ErrorKind,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
};

const INVALID: &str = "工作树与所选主仓库不匹配，或 Git 关联信息已变化";

pub(super) struct Layout {
    pub common: File,
    pub checkout: File,
    pub kind: &'static str,
    base: PathBuf,
}

pub(super) struct Objects {
    directory: File,
    path: PathBuf,
}

impl Objects {
    pub fn check(&self) -> Result<&Path, String> {
        let current = fs::symlink_metadata(&self.path).map_err(|_| UNAVAILABLE)?;
        let pinned = self.directory.metadata().map_err(|_| UNAVAILABLE)?;
        if (current.dev(), current.ino()) != (pinned.dev(), pinned.ino())
            || fs::canonicalize(&self.path).ok().as_ref() != Some(&self.path)
            || lookup(&self.directory, "info/alternates")?.is_some()
            || lookup(&self.directory, "info/http-alternates")?.is_some()
        {
            return Err(UNSUPPORTED.into());
        }
        Ok(&self.path)
    }
}

impl Layout {
    fn direct(git: File, base: PathBuf, kind: &'static str) -> Result<Self, String> {
        let checkout = git.try_clone().map_err(|_| UNAVAILABLE)?;
        Ok(Self {
            common: git,
            checkout,
            kind,
            base,
        })
    }
    pub fn objects(&self) -> Result<Objects, String> {
        if lookup(&self.common, "commondir")?.is_some() {
            return Err(UNSUPPORTED.into());
        }
        let directory = child(&self.common, "objects", true).map_err(|_| UNSUPPORTED)?;
        let store = Objects {
            directory,
            path: self.base.join("objects"),
        };
        store.check()?;
        Ok(store)
    }
}

fn line(folder: &File, path: &str) -> Result<String, String> {
    let raw = metadata(folder, path, 4096)?.ok_or(INVALID)?;
    let value = std::str::from_utf8(&raw).map_err(|_| INVALID)?;
    let value = value.strip_suffix('\n').unwrap_or(value);
    let value = value.strip_suffix('\r').unwrap_or(value);
    if value.is_empty() || value.chars().any(|c| c.is_control() || c == '\\') {
        return Err(INVALID.into());
    }
    Ok(value.to_owned())
}

// Normalize only leading parents. Never walk a path from a repository file,
// even to canonicalize it. The result is compared with picker-approved roots.
fn pointer(folder: &Path, value: &str) -> Result<PathBuf, String> {
    let mut path = folder.to_path_buf();
    let mut tail = value;
    if let Some(absolute) = value.strip_prefix('/') {
        tail = absolute;
        path = PathBuf::from("/");
    } else {
        while let Some(parent) = tail.strip_prefix("../") {
            if !path.pop() {
                return Err(INVALID.into());
            }
            tail = parent;
        }
    }
    if tail.split('/').any(|part| matches!(part, "" | "." | "..")) {
        return Err(INVALID.into());
    }
    Ok(path.join(tail))
}

pub(super) fn resolve(root: &Path, dir: &File, grant: Option<&Path>) -> Result<Layout, String> {
    match child(dir, ".git", true) {
        Ok(git) => {
            if grant.is_some() {
                return Err("当前为独立仓库，无需关联主仓库".into());
            }
            return Layout::direct(git, root.join(".git"), "standalone");
        }
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Err("当前目录不是 Git 仓库根目录".into());
        }
        Err(_) => {}
    }
    let main = grant.ok_or(UNSUPPORTED)?;
    if main == root {
        return Err(INVALID.into());
    }
    let marker = line(dir, ".git")?;
    let target = pointer(root, marker.strip_prefix("gitdir: ").ok_or(INVALID)?)?;
    let base = main.join(".git");
    let parent = super::directory(main)?;
    let common = child(&parent, ".git", true).map_err(|_| INVALID)?;
    if target.parent() == Some(base.join("worktrees").as_path()) {
        let name = target
            .file_name()
            .and_then(|s| s.to_str())
            .filter(|s| !s.starts_with('.'))
            .ok_or(INVALID)?;
        let trees = child(&common, "worktrees", true).map_err(|_| INVALID)?;
        let checkout = child(&trees, name, true).map_err(|_| INVALID)?;
        if line(&checkout, "commondir")? != "../.."
            || pointer(&target, &line(&checkout, "gitdir")?)? != root.join(".git")
        {
            return Err(INVALID.into());
        }
        return Ok(Layout {
            common,
            checkout,
            base,
            kind: "worktree",
        });
    }

    // Standard absorbed submodules only. Custom module names would require
    // interpreting repository configuration, which this helper never does.
    let relative = root
        .strip_prefix(main)
        .ok()
        .and_then(|p| p.to_str())
        .filter(|p| allowed(p))
        .ok_or(INVALID)?;
    if target != base.join("modules").join(relative) {
        return Err(INVALID.into());
    }
    let superproject = Repo::new(main, true, None)?;
    let (raw, truncated) =
        superproject.query(&["ls-files", "--stage", "-z", "--", relative], 8192)?;
    let mut entries = records(&raw);
    let (header, path) = entries
        .next()
        .and_then(|v| v.split_once('\t'))
        .ok_or(INVALID)?;
    if truncated
        || path != relative
        || !header.starts_with("160000 ")
        || !header.ends_with(" 0")
        || entries.next().is_some()
    {
        return Err(INVALID.into());
    }
    let mut module = child(&common, "modules", true).map_err(|_| INVALID)?;
    for part in relative.split('/') {
        module = child(&module, part, true).map_err(|_| INVALID)?;
    }
    Layout::direct(module, target, "submodule")
}
