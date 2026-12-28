//! Read-only, fixed-depth exception for the project skills viewer only.
//! Listing checks identities and sizes, without loading document contents.
use super::*;
use serde::{Deserialize, Serialize};
use std::{os::unix::fs::MetadataExt, path::Component};
mod content;

const LIMIT: u64 = 64 * 1024;
const DENY: &str = "请选择受信任的项目子目录，不能使用主目录或系统目录";
const INVALID: &str = "技能文档已变化或不符合安全要求，请重新列出";

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "lowercase", deny_unknown_fields)]
pub enum Request {
    List {},
    Document {
        source: Source,
        name: String,
        stamp: String,
    },
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Agents,
    Claude,
}
impl Source {
    fn folder(self, root: &File) -> io::Result<File> {
        let base = owner(child(
            root,
            match self {
                Self::Agents => ".agents",
                Self::Claude => ".claude",
            },
            true,
        )?)?;
        owner(child(&base, "skills", true)?)
    }
}

fn owner(handle: File) -> io::Result<File> {
    let meta = handle.metadata()?;
    if meta.uid() != rustix::process::geteuid().as_raw() || meta.mode() & 0o002 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(handle)
}

fn project(path: &Path) -> bool {
    let mut parts = Vec::new();
    for c in path.components() {
        match c {
            Component::RootDir => continue,
            Component::Normal(s) => {
                let Some(name) = s.to_str() else { return false };
                let name = name.to_ascii_lowercase();
                if name.starts_with('.')
                    || name.ends_with(".app")
                    || name.chars().any(ambiguous)
                    || matches!(
                        name.as_str(),
                        "node_modules"
                            | "applications"
                            | "library"
                            | "codex"
                            | "claude-code"
                            | "claude"
                            | "openai"
                            | "anthropic"
                            | "etc"
                            | "usr"
                            | "system"
                    )
                {
                    return false;
                }
                parts.push(name)
            }
            _ => return false,
        }
    }
    if !path.is_absolute() || parts.len() < 2 {
        return false;
    }
    match parts[0].as_str() {
        "users" | "home" => parts.len() > 2,
        "var" => parts[1] != "root",
        "private" => !(parts[1] == "var" && parts.get(2).is_some_and(|part| part == "root")),
        "root" => false,
        _ => true,
    }
}

fn pin(path: &Path, dev: &str, ino: &str) -> Option<File> {
    if !project(path) {
        return None;
    }
    let flags = FLAGS | OFlags::DIRECTORY;
    let mut folder = open("/", flags, Mode::empty()).ok()?;
    for part in path.components().skip(1) {
        folder = openat(&folder, part.as_os_str(), flags, Mode::empty()).ok()?;
    }
    let file = owner(folder.into()).ok()?;
    let meta = file.metadata().ok()?;
    (meta.dev().to_string() == dev && meta.ino().to_string() == ino).then_some(file)
}

fn valid(name: &str) -> bool {
    let compact = name.replace('-', "");
    safe_name(name)
        && name.chars().count() <= 64
        && !name.starts_with('-')
        && !name.ends_with('-')
        && !name.contains("--")
        && name.chars().all(|c| {
            c.is_ascii_lowercase()
                || c.is_ascii_digit()
                || c == '-'
                || ('\u{4e00}'..='\u{9fff}').contains(&c)
        })
        && !matches!(name, "synced" | "anthropic-skills")
        && !protected(&compact)
}

fn protected(compact: &str) -> bool {
    [
        "oauth",
        "credential",
        "password",
        "passwd",
        "apikey",
        "token",
        "secret",
        "privatekey",
        "accesskey",
        "authcookie",
        "密钥",
        "密码",
        "凭据",
        "凭证",
        "令牌",
    ]
    .iter()
    .any(|word| compact.contains(word))
}

fn stamp(file: &File) -> io::Result<String> {
    let m = file.metadata()?;
    if !m.is_file() || m.nlink() != 1 || !(1..=LIMIT).contains(&m.len()) || m.mode() & 0o7111 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(format!(
        "{}:{}:{}:{}:{}:{}:{}",
        m.dev(),
        m.ino(),
        m.len(),
        m.mtime(),
        m.mtime_nsec(),
        m.ctime(),
        m.ctime_nsec()
    ))
}

fn candidate(folder: &File, name: &str) -> io::Result<(File, String)> {
    if !valid(name) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let dir = owner(child(folder, name, true)?)?;
    let file = owner(child(&dir, "SKILL.md", false)?)?;
    let version = stamp(&file)?;
    Ok((file, version))
}

fn list(root: &File) -> Value {
    let mut entries = Vec::new();
    let mut partial = false;
    for source in [Source::Agents, Source::Claude] {
        let folder = match source.folder(root) {
            Ok(dir) => dir,
            Err(e) => {
                partial |= e.kind() != io::ErrorKind::NotFound;
                continue;
            }
        };
        let Ok(stream) = Dir::read_from(&folder) else {
            partial = true;
            continue;
        };
        let mut inspected = 0;
        for row in stream {
            let Ok(row) = row else {
                partial = true;
                break;
            };
            if matches!(row.file_name().to_bytes(), b"." | b"..") {
                continue;
            }
            if inspected >= 50 {
                partial = true;
                break;
            }
            inspected += 1;
            let Ok(name) = row.file_name().to_str() else {
                partial = true;
                continue;
            };
            match candidate(&folder, name) {
                Ok((_, stamp)) => entries.push(json!({"source":source,"name":name,"stamp":stamp})),
                Err(_) => partial = true,
            }
        }
    }
    entries.sort_unstable_by(|a, b| {
        a["name"]
            .as_str()
            .cmp(&b["name"].as_str())
            .then_with(|| a["source"].as_str().cmp(&b["source"].as_str()))
    });
    json!({"entries":entries,"partial":partial})
}

pub fn run(root: &Path, dev: &str, ino: &str, req: Request) -> Result<Value, String> {
    let handle = pin(root, dev, ino).ok_or(DENY)?;
    let result = match req {
        Request::List {} => list(&handle),
        Request::Document {
            source,
            name,
            stamp,
        } => content::document(&handle, source, &name, &stamp).ok_or(INVALID)?,
    };
    pin(root, dev, ino).ok_or(INVALID)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::symlink, path::PathBuf};

    fn fixture() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::Builder::new()
            .prefix("vo-skill-")
            .tempdir()
            .unwrap();
        let root = temp.path().canonicalize().unwrap().join("project");
        fs::create_dir(&root).unwrap();
        (temp, root)
    }
    fn write(root: &Path, source: &str, name: &str, data: &[u8]) -> PathBuf {
        let dir = root.join(source).join("skills").join(name);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("SKILL.md");
        fs::write(&file, data).unwrap();
        file
    }
    fn query(root: &Path, req: Request) -> Result<Value, String> {
        let m = root.metadata().unwrap();
        run(root, &m.dev().to_string(), &m.ino().to_string(), req)
    }
    fn rows(root: &Path) -> Value {
        query(root, Request::List {}).unwrap()
    }

    #[test]
    fn only_named_project_documents_are_listed() {
        let (_tmp, root) = fixture();
        assert_eq!(rows(&root), json!({"entries":[],"partial":false}));
        let marker = "sample contents";
        for source in [".agents", ".claude"] {
            write(&root, source, "review", marker.as_bytes());
            assert!(
                super::super::file(&root, &format!("{source}/skills/review/SKILL.md")).is_err()
            );
        }
        write(&root, ".agents", "检查清单", marker.as_bytes());
        write(&root, ".claude", "api-key", marker.as_bytes());
        write(&root, ".agents", "mycredentials", marker.as_bytes());
        write(&root, ".codex", "global", marker.as_bytes());
        write(&root.join("subdir"), ".agents", "nested", marker.as_bytes());
        let data = rows(&root);
        assert_eq!(data["entries"].as_array().unwrap().len(), 3);
        assert_eq!(data["entries"][0]["source"], "agents");
        assert_eq!(data["entries"][1]["source"], "claude");
        assert!(!data.to_string().contains(marker));
        assert!(data["partial"].as_bool().unwrap());
    }

    #[test]
    fn sensitive_locations_and_path_parameters_are_rejected() {
        for name in [
            "/",
            "/Users/me",
            "/home/somebody",
            "/root",
            "/private/var/root",
            "/usr/share/agent",
            "/tmp/.claude/skills/tool",
            "/home/me/.agents",
            "/tmp/Foo.app/Resources",
            "/tmp/node_modules/module",
        ] {
            assert!(!project(Path::new(name)))
        }
        for name in [
            "",
            ".",
            "..",
            "x/y",
            "-x",
            "a--b",
            "x-",
            "a.b",
            "secRet",
            "credentials",
            "api-token",
            "pass-word",
            "x\u{202e}b",
        ] {
            assert!(!valid(name))
        }
        let (_tmp, root) = fixture();
        assert!(run(&root, "0", "0", Request::List {}).is_err());
        assert!(
            serde_json::from_value::<Request>(json!({"operation":"list","path":"other"})).is_err()
        );
    }

    #[test]
    fn rejects_links_at_every_level_and_restricts_files() {
        let (_tmp, root) = fixture();
        let alternate = root.with_file_name("other");
        let normal = write(&alternate, ".agents", "review", b"sample");
        let mut local = root.clone();
        let mut target = alternate.clone();
        for name in [".agents", "skills", "review", "SKILL.md"] {
            local.push(name);
            target.push(name);
            symlink(&target, &local).unwrap();
            assert_eq!(rows(&root)["entries"], json!([]));
            fs::remove_file(&local).unwrap();
            if name != "SKILL.md" {
                fs::create_dir(&local).unwrap()
            }
        }
        fs::hard_link(normal, &local).unwrap();
        write(&root, ".agents", "huge", &vec![b'a'; LIMIT as usize + 1]);
        write(&root, ".agents", "empty", b"");
        assert_eq!(rows(&root)["entries"], json!([]));
        let alias = root.with_file_name("alias");
        symlink(&root, &alias).unwrap();
        assert!(query(&alias, Request::List {}).is_err())
    }

    #[test]
    fn each_source_is_bounded() {
        let (_tmp, root) = fixture();
        for source in [".agents", ".claude"] {
            for i in 0..51 {
                write(&root, source, &format!("review-{i}"), b"sample");
            }
        }
        let result = rows(&root);
        assert_eq!(result["entries"].as_array().unwrap().len(), 100);
        assert_eq!(result["partial"], true)
    }

    fn request(row: &Value) -> Request {
        serde_json::from_value(json!({"operation":"document","source":row["source"],"name":row["name"],"stamp":row["stamp"]})).unwrap()
    }
    #[test]
    fn only_the_same_single_document_can_be_opened() {
        let (_tmp, root) = fixture();
        let text =
            "---\nname: review\ndescription: 检查\n---\n<img src='https://invalid.example/'>\n";
        let file = write(&root, ".agents", "review", text.as_bytes());
        let item = rows(&root)["entries"][0].clone();
        let data = query(&root, request(&item)).unwrap();
        assert_eq!(data, json!({"description":"检查","text":text}));
        let mut fake = item.clone();
        fake["name"] = json!("../review");
        assert!(query(&root, request(&fake)).is_err());
        fs::rename(&file, file.with_extension("back")).unwrap();
        fs::write(&file, text).unwrap();
        assert!(query(&root, request(&item)).is_err());
        let new = rows(&root)["entries"][0].clone();
        fs::write(&file, b"replaced").unwrap();
        assert!(query(&root, request(&new)).is_err());
        fs::remove_file(&file).unwrap();
        symlink(file.with_extension("back"), &file).unwrap();
        assert!(query(&root, request(&item)).is_err());
    }
    #[test]
    fn unsafe_contents_never_enter_a_response() {
        let (_tmp, root) = fixture();
        for data in [
            b"invalid\xff".as_slice(),
            b"a\0b",
            b"unused password = sample",
            b"demo\x1b[2J",
            b"  ",
            "abc\u{202e}def".as_bytes(),
        ] {
            write(&root, ".claude", "review", data);
            let item = rows(&root)["entries"][0].clone();
            assert_eq!(query(&root, request(&item)).unwrap_err(), INVALID);
        }
        write(&root, ".claude", "review", &vec![b'x'; LIMIT as usize]);
        let item = rows(&root)["entries"][0].clone();
        assert_eq!(
            query(&root, request(&item)).unwrap()["text"]
                .as_str()
                .unwrap()
                .len(),
            LIMIT as usize
        );
    }
}
