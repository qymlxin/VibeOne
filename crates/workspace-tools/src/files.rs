//! File tools relative to one directory chosen by the desktop owner.
//! Keep the v1 Files App response shapes and reference ranking from 2820a8a.
use rustix::fs::{
    AtFlags, Dir, FileType, Mode, OFlags, Stat, fchmod, fstat, open, openat, renameat, statat,
    unlinkat,
};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{self, Read, Write},
    path::Path,
    time::{Duration, Instant},
};

const MAX_FILE: usize = 256 * 1024;
const MAX_PATH: usize = 1024;
const MAX_TREE: usize = 300;
const MAX_HITS: usize = 60;
const DENIED: &str = "请选择工作目录内可访问的普通文件或目录";
const UNAVAILABLE: &str = "无法读取工作目录，请检查目录和权限";
const CONFLICT: &str = "文件已更改或正在保存，请保留草稿并重新读取";
const CANNOT_SAVE: &str = "无法保存，请检查文件权限和磁盘空间";
const INVALID_TEXT: &str = "只能编辑完整的 UTF-8 文本，最大 256 KiB";
pub mod operations;
mod raster;
pub mod skills;
pub mod tasks;
pub use raster::image;

fn ambiguous(c: char) -> bool {
    c.is_control()
        || matches!(c, '\\' | ':' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

fn safe_name(name: &str) -> bool {
    if name.is_empty()
        || name.trim() != name
        || name.starts_with('.')
        || name.ends_with('.')
        || name.chars().any(ambiguous)
    {
        return false;
    }
    // Share the local references App's exclusions with the Git panel. These are
    // file name heuristics. A user should still only grant a reviewed checkout.
    let lower = name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "node_modules"
            | "vendor"
            | "dist"
            | "target"
            | "build"
            | "venv"
            | "__pycache__"
            | "coverage"
    ) {
        return false;
    }
    let mut previous = "";
    for part in lower.split(['-', '_', '.', ' ']) {
        if matches!(
            part,
            "credential"
                | "credentials"
                | "secret"
                | "secrets"
                | "private"
                | "password"
                | "passwords"
                | "passwd"
                | "token"
                | "tokens"
                | "apikey"
                | "accesskey"
                | "keystore"
                | "key"
                | "pem"
                | "pfx"
                | "p12"
                | "jks"
                | "kubeconfig"
                | "netrc"
                | "env"
                | "ssh"
                | "aws"
                | "sqlite"
                | "sqlite3"
                | "db"
        ) || (previous == "id" && matches!(part, "rsa" | "dsa" | "ecdsa" | "ed25519"))
            || (previous == "authorized" && part == "keys")
        {
            return false;
        }
        previous = part;
    }
    true
}

/// Lexical policy for both panels, including deleted Git paths. File access
/// additionally checks the actual directory handles, entry types and link count.
pub fn allowed(path: &str) -> bool {
    path.len() <= MAX_PATH && path.split('/').all(safe_name)
}

const FLAGS: OFlags = OFlags::RDONLY
    .union(OFlags::CLOEXEC)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::NONBLOCK)
    .union(OFlags::NOCTTY);

fn directory(meta: &Stat) -> bool {
    FileType::from_raw_mode(meta.st_mode) == FileType::Directory
}

fn visible(meta: &Stat) -> bool {
    directory(meta)
        || (FileType::from_raw_mode(meta.st_mode) == FileType::RegularFile && meta.st_nlink == 1)
}

// Never reopen a canonicalized path. Walk one component at a time from a pinned
// directory and check a regular file both before and after opening it.
pub(crate) fn child(parent: &File, name: &str, dir: bool) -> io::Result<File> {
    if matches!(name, "" | "." | "..") || name.contains('/') || name.chars().any(ambiguous) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let before = statat(parent, name, AtFlags::SYMLINK_NOFOLLOW)?;
    if directory(&before) != dir || !visible(&before) || before.st_dev != fstat(parent)?.st_dev {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let flags = if dir {
        FLAGS | OFlags::DIRECTORY
    } else {
        FLAGS
    };
    let file = File::from(openat(parent, name, flags, Mode::empty())?);
    let after = fstat(&file)?;
    if (before.st_dev, before.st_ino) != (after.st_dev, after.st_ino)
        || !visible(&after)
        || directory(&after) != dir
    {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(file)
}

fn resolve(root: &Path, path: &str, dir: bool) -> Result<File, String> {
    if !(dir && path == "." || allowed(path)) {
        return Err(DENIED.into());
    }
    let mut handle =
        File::from(open(root, FLAGS | OFlags::DIRECTORY, Mode::empty()).map_err(|_| UNAVAILABLE)?);
    if path != "." {
        let mut components = path.split('/').peekable();
        while let Some(name) = components.next() {
            handle =
                child(&handle, name, dir || components.peek().is_some()).map_err(|_| DENIED)?;
        }
    }
    Ok(handle)
}

struct Preview {
    bytes: usize,
    text: String,
    binary: bool,
    truncated: bool,
}

fn read(file: impl Read) -> io::Result<Preview> {
    let mut bytes = Vec::new();
    file.take(MAX_FILE as u64 + 1).read_to_end(&mut bytes)?;
    let length = bytes.len();
    let truncated = length > MAX_FILE;
    bytes.truncate(MAX_FILE);
    // The prefix of a valid UTF-8 file can end mid-codepoint.
    if truncated
        && let Err(e) = std::str::from_utf8(&bytes)
        && e.error_len().is_none()
    {
        bytes.truncate(e.valid_up_to());
    }
    let text = String::from_utf8(bytes).ok().filter(|s| {
        !s.chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    });
    if text.as_ref().is_some_and(|s| {
        s.lines().any(|line| {
            line.trim_start().starts_with("-----BEGIN ") && line.contains("PRIVATE KEY-----")
        })
    }) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(Preview {
        bytes: length,
        binary: text.is_none(),
        text: text.unwrap_or_default(),
        truncated,
    })
}

pub fn file(root: &Path, path: &str) -> Result<Value, String> {
    let handle = resolve(root, path, false)?;
    let size = handle.metadata().map_err(|_| DENIED)?.len();
    let preview = read(handle).map_err(|_| DENIED)?;
    Ok(
        json!({"path":path,"size":size,"binary":preview.binary,"truncated":preview.truncated,"text":preview.text}),
    )
}

fn same_entry(left: &Stat, right: &Stat) -> bool {
    (left.st_dev, left.st_ino) == (right.st_dev, right.st_ino)
}

fn editable(file: &File, original: &str) -> Result<Stat, String> {
    let meta = fstat(file).map_err(|_| DENIED)?;
    if !visible(&meta)
        || directory(&meta)
        || meta.st_uid != rustix::process::geteuid().as_raw()
        || meta.st_mode & 0o7000 != 0
        || meta.st_mode & 0o600 != 0o600
    {
        return Err(CANNOT_SAVE.into());
    }
    let current = read(file).map_err(|_| DENIED)?;
    if current.binary || current.truncated {
        return Err(INVALID_TEXT.into());
    }
    if current.text != original {
        return Err(CONFLICT.into());
    }
    Ok(meta)
}

// Keep creation, publication and cleanup relative to the same live directory.
// EXCL prevents following a pre-existing entry, including a dangling symlink.
struct Replacement<'a> {
    parent: &'a File,
    name: String,
    file: File,
}

impl<'a> Replacement<'a> {
    fn create(parent: &'a File) -> Result<Self, String> {
        let flags =
            OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        for index in 0..32 {
            let name = format!(".vibeone-edit-{}-{index}", std::process::id());
            match openat(parent, name.as_str(), flags, Mode::RUSR | Mode::WUSR) {
                Ok(fd) => {
                    return Ok(Self {
                        parent,
                        name,
                        file: fd.into(),
                    });
                }
                Err(rustix::io::Errno::EXIST) => continue,
                Err(_) => break,
            }
        }
        Err(CANNOT_SAVE.into())
    }

    fn still_ours(&self) -> bool {
        let Ok(meta) = fstat(&self.file) else {
            return false;
        };
        statat(self.parent, self.name.as_str(), AtFlags::SYMLINK_NOFOLLOW)
            .is_ok_and(|now| same_entry(&meta, &now))
    }

    fn prepare(&mut self, source: &Stat, text: &str) -> Result<(), String> {
        let meta = fstat(&self.file).map_err(|_| CANNOT_SAVE)?;
        if meta.st_nlink != 1 || meta.st_uid != source.st_uid || meta.st_gid != source.st_gid {
            return Err(CANNOT_SAVE.into());
        }
        self.file
            .write_all(text.as_bytes())
            .map_err(|_| CANNOT_SAVE)?;
        let permissions = Mode::from_raw_mode(source.st_mode & 0o777);
        fchmod(&self.file, permissions).map_err(|_| CANNOT_SAVE)?;
        self.file.sync_all().map_err(|_| CANNOT_SAVE.into())
    }

    fn publish(
        mut self,
        root: &Path,
        dir: &str,
        name: &str,
        before: &Stat,
        original: &str,
    ) -> Result<(), String> {
        let fresh = resolve(root, dir, true).map_err(|_| CONFLICT)?;
        if !same_entry(
            &fstat(self.parent).map_err(|_| CONFLICT)?,
            &fstat(&fresh).map_err(|_| CONFLICT)?,
        ) {
            return Err(CONFLICT.into());
        }
        let current = child(self.parent, name, false).map_err(|_| CONFLICT)?;
        let after = editable(&current, original)?;
        let staged = fstat(&self.file).map_err(|_| CONFLICT)?;
        if !same_entry(before, &after)
            || before.st_mode != after.st_mode
            || before.st_gid != after.st_gid
            || !self.still_ours()
            || staged.st_nlink != 1
            || staged.st_mode != before.st_mode
            || staged.st_gid != before.st_gid
            || staged.st_uid != before.st_uid
        {
            return Err(CONFLICT.into());
        }
        renameat(self.parent, self.name.as_str(), self.parent, name).map_err(|_| CANNOT_SAVE)?;
        // Publication has succeeded even if this filesystem cannot sync directories.
        self.name.clear();
        let _ = self.parent.sync_all();
        Ok(())
    }
}

impl Drop for Replacement<'_> {
    fn drop(&mut self) {
        if !self.name.is_empty() && self.still_ours() {
            let _ = unlinkat(self.parent, self.name.as_str(), AtFlags::empty());
        }
    }
}

// A concurrent fork can keep the descriptor alive until exec, even with
// CLOEXEC. Explicitly release the shared lock on every exit from save.
struct DirectoryLock<'a>(&'a File);

impl<'a> DirectoryLock<'a> {
    fn acquire(parent: &'a File) -> Result<Self, String> {
        parent.try_lock().map_err(|_| CONFLICT)?;
        Ok(Self(parent))
    }
}

impl Drop for DirectoryLock<'_> {
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

fn write_target<'a>(root: &Path, path: &'a str) -> Result<(&'a str, &'a str), String> {
    if !allowed(path)
        || root.iter().chain(Path::new(path).iter()).any(|part| {
            part.as_encoded_bytes()
                .to_ascii_lowercase()
                .ends_with(b".git")
        })
    {
        return Err(DENIED.into());
    }
    Ok(path.rsplit_once('/').unwrap_or((".", path)))
}

fn valid_text(text: &str) -> Result<(), String> {
    if text.len() > MAX_FILE || read(text.as_bytes()).map_err(|_| INVALID_TEXT)?.binary {
        return Err(INVALID_TEXT.into());
    }
    Ok(())
}

/// The authorized Editor and Compare Apps use the same confirmed replacement.
/// Compare full bytes twice, keeping original and parent descriptors pinned.
pub fn save(root: &Path, path: &str, original: &str, text: &str) -> Result<Value, String> {
    let (dir, name) = write_target(root, path)?;
    if original.len() > MAX_FILE {
        return Err(INVALID_TEXT.into());
    }
    valid_text(text)?;
    let parent = resolve(root, dir, true)?;
    // The directory lock survives replacement of a file's inode. A stale
    // second Editor must never win by acquiring a lock on the old inode.
    let _lock = DirectoryLock::acquire(&parent)?;
    let source = child(&parent, name, false).map_err(|_| DENIED)?;
    let before = editable(&source, original)?;
    if original != text {
        let mut tmp = Replacement::create(&parent)?;
        tmp.prepare(&before, text)?;
        tmp.publish(root, dir, name, &before, original)?;
    }
    Ok(json!({"path":path,"text":text,"size":text.len(),"binary":false,"truncated":false}))
}

struct Entry {
    name: String,
    dir: bool,
    size: u64,
}

struct Scan {
    deadline: Instant,
    remaining: usize,
    bytes: u64,
    truncated: bool,
}

impl Scan {
    fn new() -> Self {
        Self {
            deadline: Instant::now() + Duration::from_secs(2),
            remaining: 20_000,
            bytes: 32 * 1024 * 1024,
            truncated: false,
        }
    }

    // Sort each level before presenting it. Do not follow symlinks when
    // discovering entries, including links pointing inside the same root.
    fn entries(&mut self, dir: &File) -> io::Result<Vec<Entry>> {
        let mut result = Vec::new();
        let device = fstat(dir)?.st_dev;
        for entry in Dir::read_from(dir)? {
            let entry = entry?;
            let Ok(name) = entry.file_name().to_str() else {
                continue;
            };
            if name == "." || name == ".." {
                continue;
            }
            if self.remaining == 0 || Instant::now() >= self.deadline {
                self.truncated = true;
                break;
            }
            self.remaining -= 1;
            if !safe_name(name) {
                continue;
            }
            let Ok(meta) = statat(dir, name, AtFlags::SYMLINK_NOFOLLOW) else {
                self.truncated = true;
                continue;
            };
            if visible(&meta) && meta.st_dev == device {
                result.push(Entry {
                    name: name.into(),
                    dir: directory(&meta),
                    size: meta.st_size.max(0) as u64,
                });
            }
        }
        result.sort_unstable_by(|a, b| b.dir.cmp(&a.dir).then_with(|| a.name.cmp(&b.name)));
        Ok(result)
    }
}

fn join(parent: &str, name: &str) -> String {
    if parent == "." {
        name.to_owned()
    } else {
        format!("{parent}/{name}")
    }
}

pub fn tree(root: &Path, path: &str) -> Result<Value, String> {
    let dir = resolve(root, path, true)?;
    let mut scan = Scan::new();
    let mut entries = Vec::new();
    for entry in scan.entries(&dir).map_err(|_| UNAVAILABLE)? {
        let relative = join(path, &entry.name);
        if relative.len() > MAX_PATH {
            continue;
        }
        if entries.len() == MAX_TREE {
            scan.truncated = true;
            break;
        }
        entries.push(json!({"path":relative,"name":entry.name,"kind":if entry.dir {"directory"} else {"file"}}));
    }
    Ok(json!({"path":path,"entries":entries,"truncated":scan.truncated}))
}

// Original reference menu order: relative prefix, name prefix, substring,
// followed by an ordered abbreviation with the fewest skipped characters.
fn rank(path: &str, query: &str) -> Option<(u8, usize)> {
    let lower = path.to_lowercase();
    let name = lower.rsplit('/').next()?;
    if lower.starts_with(query) {
        return Some((0, lower.len() - query.len()));
    }
    if name.starts_with(query) {
        return Some((1, name.len() - query.len()));
    }
    if lower.contains(query) {
        return Some((2, lower.len() - query.len()));
    }
    let mut chars = lower.chars();
    let mut skips = 0;
    for wanted in query.chars() {
        skips += chars.position(|c| c == wanted)?;
    }
    Some((3, skips))
}

struct Search {
    scan: Scan,
    query: String,
    text: bool,
    names: std::collections::BinaryHeap<((u8, usize), String)>,
    matches: Vec<Value>,
}

impl Search {
    fn lines(&mut self, dir: &File, entry: &Entry, path: &str) -> io::Result<()> {
        if entry.size > MAX_FILE as u64 || self.scan.bytes < MAX_FILE as u64 + 1 {
            self.scan.truncated = true;
            return Ok(());
        }
        let preview = read(child(dir, &entry.name, false)?)?;
        self.scan.bytes -= preview.bytes as u64;
        if preview.truncated {
            self.scan.truncated = true;
            return Ok(());
        }
        if preview.binary {
            return Ok(());
        }
        for (idx, line) in preview.text.lines().enumerate() {
            let lower = line.to_lowercase();
            if let Some(pos) = lower.find(&self.query) {
                if self.matches.len() == MAX_HITS {
                    self.scan.truncated = true;
                    break;
                }
                let skip = lower[..pos].chars().count().saturating_sub(60);
                let excerpt: String = line.chars().skip(skip).take(200).collect();
                self.matches
                    .push(json!({"path":path,"line":idx+1,"text":excerpt}));
            }
        }
        Ok(())
    }

    fn walk(&mut self, dir: &File, path: &str, depth: usize) -> io::Result<()> {
        for entry in self.scan.entries(dir)? {
            if self.matches.len() == MAX_HITS || Instant::now() >= self.scan.deadline {
                self.scan.truncated = true;
                break;
            }
            let relative = join(path, &entry.name);
            if relative.len() > MAX_PATH {
                continue;
            }
            if entry.dir {
                if depth >= 32
                    || self.scan.remaining == 0
                    || child(dir, &entry.name, true)
                        .and_then(|d| self.walk(&d, &relative, depth + 1))
                        .is_err()
                {
                    self.scan.truncated = true;
                }
            } else if self.text {
                if self.lines(dir, &entry, &relative).is_err() {
                    self.scan.truncated = true
                }
            } else if let Some(score) = rank(&relative, &self.query) {
                self.names.push((score, relative));
                if self.names.len() > MAX_HITS {
                    self.names.pop();
                    self.scan.truncated = true;
                }
            }
        }
        Ok(())
    }
}

pub fn search(root: &Path, query: &str, text: bool) -> Result<Value, String> {
    if query.len() > MAX_PATH
        || query.chars().any(char::is_control)
        || (text && query.trim().is_empty())
        || (!text && (query.starts_with('/') || query.split('/').any(|part| part == "..")))
    {
        return Err("搜索内容无效".into());
    }
    let dir = resolve(root, ".", true)?;
    let mut search = Search {
        scan: Scan::new(),
        query: query.to_lowercase(),
        text,
        names: Default::default(),
        matches: Vec::new(),
    };
    search.walk(&dir, ".", 0).map_err(|_| UNAVAILABLE)?;
    for (_, path) in search.names.into_sorted_vec() {
        search
            .matches
            .push(json!({"path":path,"line":0,"text":path.rsplit('/').next()}));
    }
    Ok(json!({"matches":search.matches,"truncated":search.scan.truncated}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::{
            fs::{MetadataExt, PermissionsExt, symlink},
            net::UnixListener,
        },
        sync::Barrier,
    };
    use tempfile::tempdir;

    #[test]
    fn navigation_and_search_keep_roots_and_line_numbers_separate() {
        let a = tempdir().unwrap();
        let b = tempdir().unwrap();
        let path = "UI 组件/FastButton.ts";
        for (root, value) in [(a.path(), "第一行\r\nExample 按钮\n"), (b.path(), "另一份")]
        {
            fs::create_dir(root.join("UI 组件")).unwrap();
            fs::write(root.join(path), value).unwrap();
            assert_eq!(file(root, path).unwrap()["text"], value);
        }
        let root = a.path();
        fs::write(root.join("Fast.rs"), "").unwrap();
        let list = tree(root, ".").unwrap();
        assert_eq!(
            list["entries"][0],
            json!({"name":"UI 组件","kind":"directory","path":"UI 组件"})
        );
        assert_eq!(tree(root, "UI 组件").unwrap()["entries"][0]["path"], path);
        assert_eq!(
            search(root, "fast", false).unwrap()["matches"][0]["path"],
            "Fast.rs"
        );
        assert_eq!(
            search(root, "ufbt", false).unwrap()["matches"],
            json!([{"path":path,"text":"FastButton.ts","line":0}])
        );
        assert_eq!(
            search(root, "EXAMPLE", true).unwrap(),
            json!({"matches":[{"path":path,"text":"Example 按钮","line":2}],"truncated":false})
        );
        assert_eq!(
            search(b.path(), "EXAMPLE", true).unwrap()["matches"],
            json!([])
        );
        assert!(file(root, "UI 组件").is_err());
        assert!(tree(root, "Fast.rs").is_err());
        assert!(search(root, "", true).is_err());
        assert!(search(root, "../", false).is_err());
    }

    #[test]
    fn policy_hides_sensitive_names_and_non_regular_files_even_when_requested_directly() {
        let tmp = tempdir().unwrap();
        let root = tmp.path().join("repo");
        fs::create_dir(&root).unwrap();
        let outside = tmp.path().join("outside");
        fs::write(&outside, "outside-content").unwrap();
        for name in [
            "id_ed25519",
            "Owner.KEY",
            "demo.credentials.json",
            "private-token.yml",
            ".git",
            ".env",
            "chat.sqlite-wal",
            "a\u{202e}b",
        ] {
            assert!(!allowed(name));
            fs::write(root.join(name), "outside-content").unwrap();
            assert!(file(&root, name).is_err());
            assert!(save(&root, name, "outside-content", "new").is_err());
        }
        symlink(&outside, root.join("link")).unwrap();
        symlink(tmp.path(), root.join("folder")).unwrap();
        fs::hard_link(&outside, root.join("hard")).unwrap();
        let _socket = UnixListener::bind(root.join("sock")).unwrap();
        assert!(
            std::process::Command::new("mkfifo")
                .arg(root.join("pipe"))
                .status()
                .unwrap()
                .success()
        );
        for invalid in [
            "link",
            "hard",
            "sock",
            "pipe",
            "folder/outside",
            "../outside",
            "a/../outside",
            "a//b",
            "/absolute",
            "a\\b",
            "a:stream",
            "./name",
            "a/b/",
            ".",
            "",
        ] {
            assert_eq!(file(&root, invalid).unwrap_err(), DENIED);
            assert!(save(&root, invalid, "outside-content", "new").is_err());
        }
        assert_eq!(fs::read_to_string(&outside).unwrap(), "outside-content");
        let handle = resolve(&root, ".", true).unwrap();
        for invalid in ["", "..", ".", "folder/outside", "../outside", "/"] {
            assert!(child(&handle, invalid, true).is_err());
        }
        assert!(tree(&root, "folder").is_err());
        assert_eq!(tree(&root, ".").unwrap()["entries"], json!([]));
        assert_eq!(search(&root, "", false).unwrap()["matches"], json!([]));
        assert_eq!(
            search(&root, "outside", true).unwrap()["matches"],
            json!([])
        );
        assert!(
            file(&root, "missing")
                .unwrap_err()
                .find(root.to_str().unwrap())
                .is_none()
        );
    }

    #[test]
    fn previews_bound_the_read_without_splitting_unicode_or_returning_binary_bytes() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        let path = root.join("demo");
        let text = "Y".repeat(MAX_FILE - 1);
        fs::write(&path, format!("{text}你")).unwrap();
        let preview = file(root, "demo").unwrap();
        assert!(preview["text"] == text);
        assert_eq!(preview["binary"], false);
        assert_eq!(preview["truncated"], true);
        assert_eq!(preview["size"], MAX_FILE + 2);
        assert!(save(root, "demo", &text, "new").is_err());
        for bytes in [&b"x\0x"[..], &[0xff, 0x60], &[0xe4, 0xb8]] {
            fs::write(&path, bytes).unwrap();
            let value = file(root, "demo").unwrap();
            assert_eq!(value["binary"], true);
            assert_eq!(value["text"], "");
            assert!(save(root, "demo", "", "new").is_err());
        }
        fs::write(path, "-----BEGIN FAKE PRIVATE KEY-----\nexample").unwrap();
        assert!(file(root, "demo").is_err());
        assert!(
            save(
                root,
                "demo",
                "-----BEGIN FAKE PRIVATE KEY-----\nexample",
                "new"
            )
            .is_err()
        );
        assert_eq!(search(root, "example", true).unwrap()["matches"], json!([]));
    }

    #[test]
    fn a_duplicate_descriptor_cannot_delay_the_next_save() {
        let tmp = tempdir().unwrap();
        let other = File::open(tmp.path()).unwrap();
        let duplicate = {
            let parent = File::open(tmp.path()).unwrap();
            let _lock = DirectoryLock::acquire(&parent).unwrap();
            assert!(DirectoryLock::acquire(&other).is_err());
            parent.try_clone().unwrap()
        };
        let _next = DirectoryLock::acquire(&other).unwrap();
        drop(duplicate);
    }

    #[test]
    fn saves_are_atomic_preserve_mode_and_compare_exact_original_text() {
        let tmp = tempdir().unwrap();
        let root = tmp.path();
        fs::create_dir(root.join("应用")).unwrap();
        let relative = "应用/start script";
        let path = root.join(relative);
        let original = "#!/bin/sh\r\necho 你好\r\n";
        let replacement = "#!/bin/sh\r\necho hello  ";
        fs::write(&path, original).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o751)).unwrap();
        let old = File::open(&path).unwrap();
        let inode = old.metadata().unwrap().ino();
        save(root, relative, original, original).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().ino(), inode);
        assert_eq!(
            save(root, relative, &original.replace('\r', ""), replacement).unwrap_err(),
            CONFLICT
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        let value = save(root, relative, original, replacement).unwrap();
        assert_eq!(value, file(root, relative).unwrap());
        assert_eq!(value["text"], replacement);
        assert_eq!(read(old).unwrap().text, original);
        assert_ne!(fs::metadata(&path).unwrap().ino(), inode);
        assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o751);
        assert_eq!(save(root, relative, replacement, "").unwrap()["size"], 0);
        assert_eq!(save(root, relative, "", "你好").unwrap()["size"], 6);
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn save_is_limited_to_complete_editable_files_and_valid_replacements() {
        let tmp = tempdir().unwrap();
        let root = tmp.path();
        let path = root.join("script");
        assert!(save(root, "script", "", "new").is_err());
        assert!(!path.exists());
        fs::write(&path, "old").unwrap();
        for mode in [0o444, 0o1755] {
            fs::set_permissions(&path, fs::Permissions::from_mode(mode)).unwrap();
            assert!(save(root, "script", "old", "new").is_err());
        }
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        let oversized = "x".repeat(MAX_FILE + 1);
        for invalid in [
            "\0",
            "\u{007f}",
            "-----BEGIN FAKE PRIVATE KEY-----",
            &oversized,
        ] {
            assert!(save(root, "script", "old", invalid).is_err());
        }
        assert!(save(root, "script", &oversized, "new").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "old");
        let limit = &oversized[..MAX_FILE];
        assert_eq!(
            save(root, "script", "old", limit).unwrap()["size"],
            MAX_FILE
        );
        assert_eq!(save(root, "script", limit, "new").unwrap()["text"], "new");
        for name in [".git", "archive.GIT"] {
            let repo = root.join(name);
            fs::create_dir(&repo).unwrap();
            fs::write(repo.join("HEAD"), "old").unwrap();
            assert!(save(root, &format!("{name}/HEAD"), "old", "new").is_err());
            assert!(save(&repo, "HEAD", "old", "new").is_err());
            assert_eq!(fs::read_to_string(repo.join("HEAD")).unwrap(), "old");
        }
    }

    #[test]
    fn parallel_editors_cannot_publish_twice_from_one_original() {
        let tmp = tempdir().unwrap();
        let root = tmp.path();
        fs::write(root.join("demo"), "old").unwrap();
        let barrier = Barrier::new(8);
        let results = std::thread::scope(|s| {
            let threads: Vec<_> = (0..8)
                .map(|n| {
                    let start = &barrier;
                    s.spawn(move || {
                        start.wait();
                        save(root, "demo", "old", &format!("new {n}"))
                    })
                })
                .collect();
            threads
                .into_iter()
                .map(|t| t.join().unwrap())
                .collect::<Vec<_>>()
        });
        let mut winners = results.iter().filter_map(|r| r.as_ref().ok());
        assert_eq!(winners.next().unwrap(), &file(root, "demo").unwrap());
        assert!(winners.next().is_none());
        assert!(
            results
                .iter()
                .filter_map(|r| r.as_ref().err())
                .all(|e| e == CONFLICT)
        );
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
    }

    #[test]
    fn changes_during_preparation_reject_publication_and_clean_only_our_temporary_entry() {
        let tmp = tempdir().unwrap();
        let root = tmp.path();
        let folder = root.join("src");
        let target = folder.join("demo");
        fs::create_dir(&folder).unwrap();
        fs::write(&target, "old").unwrap();
        let parent = resolve(root, "src", true).unwrap();
        let source = child(&parent, "demo", false).unwrap();
        let before = editable(&source, "old").unwrap();
        let collision = folder.join(format!(".vibeone-edit-{}-0", std::process::id()));
        symlink(&target, &collision).unwrap();
        let stage = || {
            let mut staged = Replacement::create(&parent).unwrap();
            staged.prepare(&before, "new").unwrap();
            staged
        };
        let reject = |staged: Replacement<'_>| {
            assert_eq!(
                staged
                    .publish(root, "src", "demo", &before, "old")
                    .unwrap_err(),
                CONFLICT
            );
        };
        let pending = stage();
        fs::write(&target, "external").unwrap();
        reject(pending);
        assert_eq!(fs::read_to_string(&target).unwrap(), "external");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);
        fs::write(&target, "old").unwrap();
        let pending = stage();
        let swapped = folder.join(&pending.name);
        fs::remove_file(&swapped).unwrap();
        fs::write(&swapped, "unrelated").unwrap();
        reject(pending);
        assert_eq!(fs::read_to_string(swapped).unwrap(), "unrelated");
        assert!(collision.is_symlink());
        let pending = stage();
        fs::rename(&folder, root.join("moved")).unwrap();
        fs::create_dir(&folder).unwrap();
        fs::write(&target, "old").unwrap();
        reject(pending);
        assert_eq!(fs::read_to_string(&target).unwrap(), "old");
        assert_eq!(fs::read_to_string(root.join("moved/demo")).unwrap(), "old");
        assert_eq!(fs::read_dir(root.join("moved")).unwrap().count(), 3);
    }

    #[test]
    fn bounded_results_sort_before_truncation() {
        let temp = tempdir().unwrap();
        let root = temp.path();
        for i in (0..MAX_TREE).rev() {
            fs::write(root.join(format!("test{i:03}")), "Example\n").unwrap();
        }
        assert_eq!(tree(root, ".").unwrap()["truncated"], false);
        fs::write(root.join("aaa-test"), "").unwrap();
        let list = tree(root, ".").unwrap();
        assert_eq!(list["truncated"], true);
        assert_eq!(list["entries"][0]["path"], "aaa-test");
        assert_eq!(list["entries"].as_array().unwrap().len(), MAX_TREE);
        for (q, text) in [("test", false), ("example", true)] {
            let found = search(root, q, text).unwrap();
            assert_eq!(found["matches"].as_array().unwrap().len(), MAX_HITS);
            assert_eq!(found["truncated"], true);
            assert_eq!(found["matches"][0]["path"], "test000");
        }
    }
}
