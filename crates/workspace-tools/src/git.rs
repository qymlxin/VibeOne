//! Local, read-only Git views. Even status may invoke a repository's clean
//! filter. Give Git a private metadata directory with only a pinned HEAD and
//! an index snapshot, never the repository's config, hooks, refs or remotes.
use crate::files::{allowed, child};
mod linked;
use rustix::fs::{Mode, OFlags, fcntl_setfl, open};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read},
    os::unix::fs::PermissionsExt,
    path::Path,
    process::{Command, Stdio},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const UNAVAILABLE: &str = "无法读取 Git 元数据，请检查权限与仓库完整性";
const UNSUPPORTED: &str = "关联工作树或子模块请另选主仓库。暂不支持外部对象库与非标准元数据";
const QUERY_FAILED: &str = "Git 查询失败，请检查仓库、索引格式和访问权限";
const DENIED: &str = "请选择安全的、已跟踪的普通文件";
const TOO_LARGE: &str = "Git 数据超出本次查询限制";
const PATCH_LIMIT: usize = 256 * 1024;
const STATUS_LIMIT: usize = 1024 * 1024;
const MAX_FILES: usize = 1000;

// Missing entries are valid for loose refs, unborn repositories and deletions.
// Unsafe entries (including links) must never be treated as missing.
fn lookup(parent: &File, path: &str) -> Result<Option<File>, String> {
    let mut dir = parent.try_clone().map_err(|_| UNAVAILABLE)?;
    let mut names = path.split('/').peekable();
    while let Some(name) = names.next() {
        if matches!(name, "" | "." | "..") {
            return Err(UNAVAILABLE.into());
        }
        match child(&dir, name, names.peek().is_some()) {
            Ok(f) => dir = f,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(UNAVAILABLE.into()),
        }
    }
    Ok(Some(dir))
}

fn metadata(git: &File, path: &str, limit: u64) -> Result<Option<Vec<u8>>, String> {
    let Some(file) = lookup(git, path)? else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    if bytes.len() as u64 > limit {
        return Err(TOO_LARGE.into());
    }
    Ok(Some(bytes))
}

fn valid_id(id: &str) -> bool {
    matches!(id.len(), 40 | 64) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn head(checkout: &File, git: &File) -> Result<(String, Option<String>), String> {
    let bytes = metadata(checkout, "HEAD", 1024)?.ok_or(UNAVAILABLE)?;
    let head = std::str::from_utf8(&bytes)
        .map_err(|_| UNAVAILABLE)?
        .trim_end();
    if valid_id(head) {
        return Ok((String::new(), Some(head.to_owned())));
    }
    let reference = head.strip_prefix("ref: ").ok_or(UNAVAILABLE)?;
    let name = reference.strip_prefix("refs/heads/").ok_or(UNAVAILABLE)?;
    if name.is_empty()
        || name.contains("..")
        || name
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return Err(UNAVAILABLE.into());
    }
    let oid = if let Some(loose) = metadata(git, reference, 128)? {
        Some(
            std::str::from_utf8(&loose)
                .map_err(|_| UNAVAILABLE)?
                .trim_end()
                .to_owned(),
        )
    } else {
        let packed = metadata(git, "packed-refs", 16 * 1024 * 1024)?.unwrap_or_default();
        packed
            .split(|&b| b == b'\n')
            .filter_map(|line| std::str::from_utf8(line).ok())
            .filter_map(|line| line.split_once(' '))
            .find_map(|(id, r)| (r == reference).then(|| id.to_owned()))
    };
    if oid.as_deref().is_some_and(|id| !valid_id(id)) {
        return Err(UNAVAILABLE.into());
    }
    Ok((name.to_owned(), oid))
}

struct Repo<'a> {
    root: &'a Path,
    dir: File,
    objects: linked::Objects,
    kind: &'static str,
    private: tempfile::TempDir,
    branch: String,
    unborn: bool,
    deadline: Instant,
}

fn directory(root: &Path) -> Result<File, String> {
    Ok(File::from(
        open(
            root,
            OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
        )
        .map_err(|_| UNAVAILABLE)?,
    ))
}

impl<'a> Repo<'a> {
    fn new(root: &'a Path, index: bool, grant: Option<&Path>) -> Result<Self, String> {
        let deadline = Instant::now() + Duration::from_secs(6);
        let dir = directory(root)?;
        let layout = linked::resolve(root, &dir, grant)?;
        let objects = layout.objects()?;
        let (branch, id) = head(&layout.checkout, &layout.common)?;
        let tmp = Path::new("/tmp").canonicalize().map_err(|_| UNAVAILABLE)?;
        if tmp.starts_with(root) {
            return Err(UNSUPPORTED.into());
        }
        let private = tempfile::Builder::new()
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir_in(tmp)
            .map_err(|_| UNAVAILABLE)?;
        let meta = private.path();
        fs::create_dir(meta.join("refs")).map_err(|_| UNAVAILABLE)?;
        fs::write(
            meta.join("HEAD"),
            format!("{}\n", id.as_deref().unwrap_or("ref: refs/heads/unborn")),
        )
        .map_err(|_| UNAVAILABLE)?;
        if id.as_ref().is_some_and(|hash| hash.len() == 64) {
            fs::write(
                meta.join("config"),
                "[core]\nrepositoryformatversion = 1\n[extensions]\nobjectformat = sha256\n",
            )
            .map_err(|_| UNAVAILABLE)?;
        }
        if index {
            if let Some(bytes) = metadata(&layout.checkout, "index", 32 * 1024 * 1024)? {
                fs::write(meta.join("index"), bytes).map_err(|_| UNAVAILABLE)?;
            }
            if let Some(excludes) = metadata(&layout.common, "info/exclude", STATUS_LIMIT as u64)? {
                fs::create_dir(meta.join("info")).map_err(|_| UNAVAILABLE)?;
                fs::write(meta.join("info/exclude"), excludes).map_err(|_| UNAVAILABLE)?;
            }
        }
        Ok(Self {
            root,
            dir,
            objects,
            kind: layout.kind,
            private,
            branch,
            unborn: id.is_none(),
            deadline,
        })
    }

    fn query(&self, args: &[&str], limit: usize) -> Result<(Vec<u8>, bool), String> {
        let mut process = Command::new("/usr/bin/git")
            .current_dir(self.root)
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("LC_ALL", "C")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_ATTR_NOSYSTEM", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_ALLOW_PROTOCOL", "")
            .env("GIT_NO_REPLACE_OBJECTS", "1")
            .env("GIT_DIR", self.private.path())
            .env("GIT_WORK_TREE", self.root)
            .env("GIT_OBJECT_DIRECTORY", self.objects.check()?)
            .args([
                "--no-pager",
                "--literal-pathspecs",
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.bigFileThreshold=8m",
                "-c",
                "core.quotePath=false",
            ])
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|_| "无法启动系统 Git")?;
        let result = (|| {
            let mut stream = process.stdout.take().ok_or(QUERY_FAILED)?;
            fcntl_setfl(&stream, OFlags::NONBLOCK).map_err(|_| QUERY_FAILED)?;
            let mut bytes = Vec::new();
            let mut buf = [0u8; 8192];
            while Instant::now() < self.deadline {
                match stream.read(&mut buf) {
                    Ok(0) => {
                        if let Some(status) = process.try_wait().map_err(|_| QUERY_FAILED)? {
                            return if status.success() {
                                Ok((bytes, false))
                            } else {
                                Err(QUERY_FAILED.into())
                            };
                        }
                    }
                    Ok(n) => {
                        bytes.extend_from_slice(&buf[..n]);
                        if bytes.len() > limit {
                            bytes.truncate(limit);
                            return Ok((bytes, true));
                        }
                        continue;
                    }
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => {}
                    Err(_) => return Err(QUERY_FAILED.into()),
                }
                std::thread::sleep(Duration::from_millis(2));
            }
            Err("Git 查询超时".into())
        })();
        if !matches!(result, Ok((_, false))) {
            let _ = process.kill();
            let _ = process.wait();
        }
        self.objects.check()?;
        result
    }
}

const DIFF: &[&str] = &[
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--no-renames",
    "--ignore-submodules=all",
];

fn records(bytes: &[u8]) -> impl Iterator<Item = &str> {
    bytes
        .split_inclusive(|&b| b == 0)
        .filter_map(|r| std::str::from_utf8(r.strip_suffix(&[0])?).ok())
}

pub fn link(root: &Path, main: &Path) -> Result<Value, String> {
    let repo = Repo::new(root, true, Some(main))?;
    Ok(json!({"kind":repo.kind}))
}

/// Enumerate visible paths without a working index, config or hook write.
/// Read the path list again from a fresh index to reject scope changes.
pub fn visit(
    root: &Path,
    grant: Option<&Path>,
    scope: &str,
    mut collect: impl FnMut(&str, File) -> Result<(), String>,
) -> Result<usize, String> {
    if scope != "." && !allowed(scope) {
        return Err(DENIED.into());
    }
    let repo = Repo::new(root, true, grant)?;
    let paths = |repo: &Repo<'_>| {
        let (raw, cut) = repo.query(
            &[
                "ls-files",
                "--cached",
                "--others",
                "--exclude-standard",
                "-z",
                "--",
                scope,
            ],
            2 * 1024 * 1024,
        )?;
        if cut || raw.iter().filter(|&&ch| ch == 0).count() > 10000 {
            return Err("文件列表过大，请缩小任务范围".to_owned());
        }
        Ok(raw)
    };
    let first = paths(&repo)?;
    let mut omitted = 0;
    let mut seen = std::collections::HashSet::new();
    for raw in first.split_inclusive(|&c| c == 0) {
        if Instant::now() >= repo.deadline {
            return Err("任务记录超时，请缩小范围".into());
        }
        let Some(path) = raw
            .strip_suffix(&[0])
            .and_then(|x| std::str::from_utf8(x).ok())
            .filter(|x| allowed(x))
        else {
            omitted += 1;
            continue;
        };
        if !seen.insert(path) {
            continue;
        }
        match lookup(&repo.dir, path) {
            Ok(Some(file)) => collect(path, file)?,
            Ok(None) => (),
            Err(_) => omitted += 1,
        }
    }
    let next = Repo::new(root, true, grant)?;
    if first != paths(&next)? {
        return Err("采集期间文件范围发生变化，请重试".into());
    }
    Ok(omitted)
}

pub fn changes(root: &Path, grant: Option<&Path>) -> Result<Value, String> {
    let repo = Repo::new(root, true, grant)?;
    // A rename is a delete plus an add. This keeps the two paths subject to
    // independent access checks, including when the old name is sensitive.
    let (status, mut truncated) = repo.query(
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
            "--no-renames",
            "--ignore-submodules=all",
            "--",
            ".",
        ],
        STATUS_LIMIT,
    )?;
    let mut files = Vec::new();
    let mut indices = HashMap::new();
    let mut encoded = 0;
    for record in records(&status) {
        if Instant::now() > repo.deadline {
            truncated = true;
            break;
        }
        let Some(path) = record.get(3..) else {
            continue;
        };
        if !allowed(path) || lookup(&repo.dir, path).is_err() {
            continue;
        }
        // Leave room for JSON quotes and per-file statistics in the 2 MiB IPC frame.
        encoded += path.len() + path.bytes().filter(|b| *b == b'"').count();
        if files.len() == MAX_FILES || encoded > STATUS_LIMIT {
            truncated = true;
            break;
        }
        let state = &record[..2];
        let untracked = state == "??";
        indices.insert(path, files.len());
        files.push(json!({
            "path": path, "status": state, "untracked": untracked,
            "staged": !untracked && !state.starts_with(' '),
            "unstaged": !untracked && !state.ends_with(' '),
        }));
    }
    let (mut added, mut removed) = (0u64, 0u64);
    let mut available = !truncated;
    if available && files.iter().any(|f| f["untracked"] == false) {
        let mut args = DIFF.to_vec();
        args.extend([
            "--numstat",
            "-z",
            if repo.unborn { "--cached" } else { "HEAD" },
            "--",
            ".",
        ]);
        if let Ok((stats, false)) = repo.query(&args, STATUS_LIMIT) {
            for record in records(&stats) {
                let mut fields = record.splitn(3, '\t');
                let (Some(a), Some(r), Some(path)) = (fields.next(), fields.next(), fields.next())
                else {
                    continue;
                };
                let (Ok(a), Ok(r), Some(&i)) =
                    (a.parse::<u64>(), r.parse::<u64>(), indices.get(path))
                else {
                    continue;
                };
                files[i]["added"] = json!(a);
                files[i]["removed"] = json!(r);
                added += a;
                removed += r;
            }
        } else {
            available = false
        }
    }
    Ok(json!({
        "isGit": true, "files": files, "branch": repo.branch,
        "added": added, "removed": removed, "statsAvailable": available,
        "truncated": truncated,
        "collectedAt": SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis(),
    }))
}

// Even a literal pathspec can match descendants of a deleted directory. Check
// each side in the same index/HEAD snapshot before accepting a single-file diff.
fn tracked(repo: &Repo<'_>, args: &[&str], path: &str) -> Result<bool, String> {
    let (entries, truncated) = repo.query(args, 8192)?;
    if truncated || std::str::from_utf8(&entries).is_err() {
        return Err(DENIED.into());
    }
    for line in records(&entries) {
        let (header, name) = line.split_once('\t').ok_or(DENIED)?;
        if name != path || !(header.starts_with("100644 ") || header.starts_with("100755 ")) {
            return Err(DENIED.into());
        }
    }
    Ok(!entries.is_empty())
}

pub fn diff(root: &Path, path: &str, staged: bool, grant: Option<&Path>) -> Result<Value, String> {
    if !allowed(path) {
        return Err(DENIED.into());
    }
    let repo = Repo::new(root, true, grant)?;
    let working = lookup(&repo.dir, path).map_err(|_| DENIED)?;
    let indexed = tracked(&repo, &["ls-files", "--stage", "-z", "--", path], path)?;
    let committed =
        staged && !repo.unborn && tracked(&repo, &["ls-tree", "-z", "HEAD", "--", path], path)?;
    if !(indexed || committed) {
        return Err(DENIED.into());
    }
    let mut args = DIFF.to_vec();
    if staged {
        args.push("--cached")
    }
    args.extend(["--", path]);
    let (mut bytes, truncated) = repo.query(&args, PATCH_LIMIT)?;
    if truncated
        && let Err(error) = std::str::from_utf8(&bytes)
        && error.error_len().is_none()
    {
        bytes.truncate(error.valid_up_to());
    }
    // The preview labels binary files in bytes. Measure the selected version,
    // not Git's “Binary files ... differ” marker. For deletions use the old side.
    let size = if !staged && let Some(file) = working {
        file.metadata().map_err(|_| DENIED)?.len()
    } else {
        let object = if indexed {
            format!(":{path}")
        } else {
            format!("HEAD:{path}")
        };
        let (raw, _) = repo.query(&["cat-file", "-s", &object], 32)?;
        std::str::from_utf8(&raw)
            .ok()
            .and_then(|s| s.trim_end().parse::<u64>().ok())
            .ok_or(QUERY_FAILED)?
    };
    let text = String::from_utf8(bytes).ok().filter(|s| {
        !s.chars()
            .any(|ch| ch.is_control() && !matches!(ch, '\t' | '\r' | '\n'))
            && !s.lines().any(|line| line.starts_with("Binary files "))
    });
    if text
        .as_ref()
        .is_some_and(|s| s.contains("PRIVATE KEY-----"))
    {
        return Err(DENIED.into());
    }
    Ok(
        json!({"path":path,"staged":staged,"size":size,"binary":text.is_none(),"text":text.unwrap_or_default(),"truncated":truncated}),
    )
}

fn label(raw: &str) -> String {
    if raw.contains("PRIVATE KEY-----") {
        return "[已隐藏]".into();
    }
    raw.chars().filter(|c| !c.is_control()).take(300).collect()
}

pub fn history(root: &Path, grant: Option<&Path>) -> Result<Value, String> {
    let repo = Repo::new(root, false, grant)?;
    let mut commits = Vec::new();
    let mut truncated = false;
    if !repo.unborn {
        let (raw, limited) = repo.query(
            &[
                "log",
                "-20",
                "-z",
                "--no-decorate",
                "--no-show-signature",
                "--no-notes",
                "--format=%H%x00%s%x00%an%x00%ct",
            ],
            PATCH_LIMIT,
        )?;
        truncated = limited;
        let mut fields = raw
            .split_inclusive(|&b| b == 0)
            .map_while(|r| r.strip_suffix(&[0]).map(String::from_utf8_lossy));
        while let (Some(id), Some(subject), Some(author), Some(seconds)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        {
            let date = seconds
                .parse::<i64>()
                .ok()
                .and_then(|s| s.checked_mul(1000))
                .ok_or(QUERY_FAILED)?;
            if !valid_id(&id) {
                return Err(QUERY_FAILED.into());
            }
            commits.push(
                json!({"id":id,"subject":label(&subject),"author":label(&author),"date":date}),
            );
        }
    }
    Ok(json!({"commits":commits,"truncated":truncated}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn changes(root: &Path) -> Result<Value, String> {
        super::changes(root, None)
    }
    fn history(root: &Path) -> Result<Value, String> {
        super::history(root, None)
    }
    fn diff(root: &Path, path: &str, staged: bool) -> Result<Value, String> {
        super::diff(root, path, staged, None)
    }
    use std::os::unix::fs::symlink;
    fn fixture(root: &Path, args: &[&str]) {
        let status = Command::new("/usr/bin/git")
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .current_dir(root)
            .args([
                "-c",
                "user.name=Local Reviewer",
                "-c",
                "user.email=test@example.invalid",
            ])
            .args(args)
            .status()
            .unwrap();
        assert!(status.success(), "{args:?}");
    }
    fn setup() -> tempfile::TempDir {
        // Production roots are always canonicalized by the native owner.
        let dir = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        fixture(dir.path(), &["init", "-q", "-b", "main"]);
        dir
    }
    fn commit(root: &Path, message: &str) {
        fixture(root, &["add", "-A"]);
        fixture(root, &["commit", "-q", "-m", message]);
    }

    #[test]
    fn linked_checkout_requires_the_exact_main_grant_and_uses_its_own_index() {
        let dir = setup();
        let main = dir.path();
        let sibling = tempfile::tempdir().unwrap();
        let checkout = sibling.path().canonicalize().unwrap().join("review");
        fs::write(main.join("note"), "baseline\n").unwrap();
        commit(main, "base");
        fixture(
            main,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "linked",
                checkout.to_str().unwrap(),
            ],
        );
        let path = checkout.join("note");
        fs::write(&path, "index\n").unwrap();
        fixture(&checkout, &["add", "note"]);
        fs::write(&path, "checkout\n").unwrap();
        fs::write(main.join("note"), "unrelated\n").unwrap();
        fixture(main, &["pack-refs", "--all"]);
        assert!(changes(&checkout).is_err());
        assert!(link(&checkout, sibling.path()).is_err());
        assert!(link(main, main).is_err());
        assert_eq!(link(&checkout, main).unwrap()["kind"], "worktree");
        let result = super::changes(&checkout, Some(main)).unwrap();
        assert_eq!(result["branch"], "linked");
        assert_eq!(result["files"][0]["status"], "MM");
        for (staged, line) in [(true, "+index"), (false, "+checkout")] {
            let patch = super::diff(&checkout, "note", staged, Some(main)).unwrap();
            let text = patch["text"].as_str().unwrap();
            assert!(text.contains(line));
            assert!(!text.contains("unrelated"));
        }
        assert_eq!(
            super::history(&checkout, Some(main)).unwrap()["commits"][0]["subject"],
            "base"
        );
        fixture(&checkout, &["checkout", "-q", "--detach"]);
        assert_eq!(super::changes(&checkout, Some(main)).unwrap()["branch"], "");
        let metadata = main.join(".git/worktrees/review");
        fs::write(metadata.join("commondir"), "../../other").unwrap();
        assert!(link(&checkout, main).is_err());
        fs::write(metadata.join("commondir"), "../..\n").unwrap();
        fs::write(metadata.join("gitdir"), "../wrong/.git\n").unwrap();
        assert!(link(&checkout, main).is_err());
        fs::remove_file(metadata.join("gitdir")).unwrap();
        symlink(checkout.join(".git"), metadata.join("gitdir")).unwrap();
        assert!(link(&checkout, main).is_err());
    }

    #[test]
    fn absorbed_submodule_requires_a_matching_superproject_gitlink() {
        let dir = setup();
        let main = dir.path();
        let module = main.join("libs/tool");
        fs::create_dir_all(&module).unwrap();
        fixture(&module, &["init", "-q", "-b", "module"]);
        fs::write(module.join("note"), "module\n").unwrap();
        commit(&module, "inner");
        let head = fs::read_to_string(module.join(".git/refs/heads/module")).unwrap();
        fs::create_dir_all(main.join(".git/modules/libs")).unwrap();
        fs::rename(module.join(".git"), main.join(".git/modules/libs/tool")).unwrap();
        fs::write(
            module.join(".git"),
            "gitdir: ../../.git/modules/libs/tool\n",
        )
        .unwrap();
        assert!(link(&module, main).is_err());
        fixture(
            main,
            &[
                "update-index",
                "--add",
                "--cacheinfo",
                "160000",
                head.trim(),
                "libs/tool",
            ],
        );
        assert!(history(&module).is_err());
        assert_eq!(link(&module, main).unwrap()["kind"], "submodule");
        assert_eq!(
            super::history(&module, Some(main)).unwrap()["commits"][0]["subject"],
            "inner"
        );
        fs::write(module.join("note"), "changed\n").unwrap();
        assert_eq!(
            super::changes(&module, Some(main)).unwrap()["files"][0]["status"],
            " M"
        );
        fs::write(module.join(".git"), "gitdir: ../../.git/modules/wrong\n").unwrap();
        assert!(link(&module, main).is_err());
    }

    #[test]
    fn unborn_then_combined_staged_and_worktree_changes() {
        let dir = setup();
        let root = dir.path();
        assert_eq!(history(root).unwrap()["commits"], json!([]));
        let path = "文字 notes.md";
        fs::write(root.join(path), "version one\n").unwrap();
        fixture(root, &["add", path]);
        let result = changes(root).unwrap();
        assert_eq!(result["branch"], "main");
        assert_eq!(result["files"][0]["status"], "A ");
        assert_eq!(result["added"], 1);
        assert!(
            diff(root, path, true).unwrap()["text"]
                .as_str()
                .unwrap()
                .contains("+version one")
        );
        commit(root, "第一版");
        fs::write(root.join(path), "staged\n").unwrap();
        fixture(root, &["add", path]);
        let index = fs::read(root.join(".git/index")).unwrap();
        fs::write(root.join(path), "working\nalso new\n").unwrap();
        fs::write(root.join("new"), "untracked").unwrap();
        fs::write(root.join(".git/info/exclude"), "ignored.txt\n").unwrap();
        fs::write(root.join("ignored.txt"), "ignored").unwrap();
        let result = changes(root).unwrap();
        assert_eq!(
            result["files"][0],
            json!({"path":path,"status":"MM","staged":true,"unstaged":true,"untracked":false,"added":2,"removed":1})
        );
        assert_eq!(result["files"][1]["untracked"], true);
        assert_eq!(result["files"][1]["path"], "new");
        assert_eq!(result["files"].as_array().unwrap().len(), 2);
        assert!(diff(root, "new", false).is_err());
        let patch = diff(root, path, true).unwrap();
        assert!(
            patch["text"]
                .as_str()
                .unwrap()
                .contains("-version one\n+staged")
        );
        let patch = diff(root, path, false).unwrap();
        assert!(
            patch["text"]
                .as_str()
                .unwrap()
                .contains("-staged\n+working")
        );
        assert_eq!(index, fs::read(root.join(".git/index")).unwrap());
    }

    #[test]
    fn filters_hooks_and_text_conversion_are_never_called() {
        let dir = setup();
        let root = dir.path();
        fs::write(root.join("note"), "original").unwrap();
        commit(root, "base");
        fs::write(
            root.join(".gitattributes"),
            "note filter=block diff=block\n",
        )
        .unwrap();
        for key in [
            "core.fsmonitor",
            "filter.block.clean",
            "diff.block.command",
            "diff.block.textconv",
        ] {
            fixture(root, &["config", key, "touch UNEXPECTED; exit 1"]);
        }
        fixture(root, &["config", "filter.block.required", "true"]);
        fs::write(root.join("note"), "new content").unwrap();
        assert_eq!(changes(root).unwrap()["files"][0]["status"], " M");
        assert!(
            diff(root, "note", false).unwrap()["text"]
                .as_str()
                .unwrap()
                .contains("+new content")
        );
        assert!(!root.join("UNEXPECTED").exists());
    }

    #[test]
    fn missing_directory_and_sensitive_paths_cannot_expand_to_a_diff() {
        let dir = setup();
        let root = dir.path();
        fs::create_dir(root.join("sub")).unwrap();
        for name in ["sub/.env", "sub/password.txt", "sub/file", "*", "binary"] {
            fs::write(root.join(name), "base").unwrap();
        }
        symlink("sub/.env", root.join("shortcut")).unwrap();
        commit(root, "start");
        fs::remove_dir_all(root.join("sub")).unwrap();
        fs::remove_file(root.join("shortcut")).unwrap();
        fs::write(root.join("binary"), b"\x00hidden").unwrap();
        fs::write(root.join("*"), "only this").unwrap();
        let list = changes(root).unwrap().to_string();
        assert!(!list.contains(".env") && !list.contains("password.txt"));
        for path in [
            "../whatever",
            "/tmp/file",
            ".git/config",
            "sub",
            "sub/.env",
            "sub/password.txt",
            "shortcut",
            ":(glob)**",
        ] {
            assert!(diff(root, path, false).is_err(), "{path}");
        }
        assert_eq!(diff(root, "binary", false).unwrap()["binary"], true);
        let patch = diff(root, "*", false).unwrap();
        assert!(!patch["text"].as_str().unwrap().contains("sub/"));
        assert!(patch["text"].as_str().unwrap().contains("+only this"));
        fixture(root, &["add", "-A"]);
        assert!(diff(root, "sub", true).is_err());
        assert!(diff(root, "shortcut", true).is_err());
        assert!(
            diff(root, "sub/file", true).unwrap()["text"]
                .as_str()
                .unwrap()
                .contains("-base")
        );
    }

    #[test]
    fn packed_and_detached_heads_show_twenty_local_subjects_only() {
        let dir = setup();
        let root = dir.path();
        for i in 0..21 {
            fixture(
                root,
                &[
                    "commit",
                    "-q",
                    "--allow-empty",
                    "-m",
                    &format!("title {i}"),
                    "-m",
                    "hidden body",
                ],
            );
        }
        fixture(root, &["pack-refs", "--all"]);
        let result = history(root).unwrap();
        let commits = result["commits"].as_array().unwrap();
        assert_eq!(commits.len(), 20);
        assert_eq!(commits[0]["author"], "Local Reviewer");
        assert_eq!(commits[0]["subject"], "title 20");
        assert!(commits[0]["date"].as_i64().unwrap() > 1_000_000_000_000);
        assert!(!result.to_string().contains("hidden body"));
        fixture(root, &["checkout", "-q", "--detach"]);
        assert_eq!(changes(root).unwrap()["branch"], "");
        assert_eq!(result, history(root).unwrap());
    }

    #[test]
    fn bad_metadata_never_looks_like_a_clean_checkout() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(changes(root).unwrap_err().contains("不是 Git"));
        fs::write(root.join(".git"), "gitdir: ../repo").unwrap();
        assert_eq!(changes(root).unwrap_err(), UNSUPPORTED);
        let dir = setup();
        let root = dir.path();
        fs::write(root.join(".git/objects/info/alternates"), "../other").unwrap();
        assert_eq!(changes(root).unwrap_err(), UNSUPPORTED);
        fs::remove_file(root.join(".git/objects/info/alternates")).unwrap();
        fs::write(root.join(".git/index"), "broken").unwrap();
        assert!(changes(root).is_err());
    }

    #[test]
    fn binary_size_tracks_the_selected_side_including_deletions() {
        let dir = setup();
        let root = dir.path();
        let path = "photo";
        fs::write(root.join(path), b"\0old").unwrap();
        commit(root, "base");
        fs::write(root.join(path), b"\0staged").unwrap();
        fixture(root, &["add", path]);
        fs::write(root.join(path), b"\0modified").unwrap();
        assert_eq!(diff(root, path, false).unwrap()["size"], 9);
        assert_eq!(diff(root, path, true).unwrap()["size"], 7);
        fs::remove_file(root.join(path)).unwrap();
        assert_eq!(diff(root, path, false).unwrap()["size"], 7);
        fixture(root, &["add", "-A"]);
        assert_eq!(diff(root, path, true).unwrap()["size"], 4);
    }

    #[test]
    fn omit_linked_and_sensitive_content() {
        let dir = setup();
        let root = dir.path();
        fs::write(root.join("safe"), "before").unwrap();
        fs::write(root.join(".env"), "sensitive").unwrap();
        commit(root, "base");
        fs::write(root.join("safe"), "-----BEGIN OPENSSH PRIVATE KEY-----").unwrap();
        assert!(diff(root, "safe", false).is_err());
        fs::hard_link(root.join(".env"), root.join("linked")).unwrap();
        symlink(".env", root.join("pointer")).unwrap();
        let result = changes(root).unwrap();
        assert_eq!(result["files"].as_array().unwrap().len(), 1);
        assert!(diff(root, "linked", false).is_err());
        assert!(diff(root, "pointer", false).is_err());
    }

    #[test]
    fn output_and_time_are_bounded() {
        let dir = setup();
        let root = dir.path();
        fs::write(root.join("large"), "old\n").unwrap();
        commit(root, "initial");
        fs::write(root.join("large"), "长文本\n".repeat(40000)).unwrap();
        let patch = diff(root, "large", false).unwrap();
        assert_eq!(patch["truncated"], true);
        assert_eq!(patch["binary"], false);
        assert!(patch["text"].as_str().unwrap().len() <= PATCH_LIMIT);
        let mut repo = Repo::new(root, true, None).unwrap();
        repo.deadline = Instant::now();
        assert!(repo.query(&["status"], 1024).unwrap_err().contains("超时"));
    }
}
