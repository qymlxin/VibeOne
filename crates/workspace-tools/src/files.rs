//! Read-only, relative to one directory chosen by the desktop owner.
//! Keep the v1 Files App response shapes and reference ranking from 2820a8a.
use rustix::fs::{AtFlags, Dir, FileType, Mode, OFlags, Stat, fstat, open, openat, statat};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{self, Read},
    path::Path,
    time::{Duration, Instant},
};

const MAX_FILE: usize = 256 * 1024;
const MAX_PATH: usize = 1024;
const MAX_TREE: usize = 300;
const MAX_HITS: usize = 60;
const DENIED: &str = "请选择工作目录内可访问的普通文件或目录";
const UNAVAILABLE: &str = "无法读取工作目录，请检查目录和权限";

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

fn read(file: File) -> io::Result<Preview> {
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
        os::unix::{fs::symlink, net::UnixListener},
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
        }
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
        for bytes in [&b"x\0x"[..], &[0xff, 0x60], &[0xe4, 0xb8]] {
            fs::write(&path, bytes).unwrap();
            let value = file(root, "demo").unwrap();
            assert_eq!(value["binary"], true);
            assert_eq!(value["text"], "");
        }
        fs::write(path, "-----BEGIN FAKE PRIVATE KEY-----\nexample").unwrap();
        assert!(file(root, "demo").is_err());
        assert_eq!(search(root, "example", true).unwrap()["matches"], json!([]));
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
