//! Offline, explicit conversation conversion. There is no model, HTTP or queue client.
mod group;
mod legacy;
mod library;
mod target;

use rusqlite::{Connection, OpenFlags, limits::Limit};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    env,
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

type Result<T> = std::result::Result<T, &'static str>;
const USAGE: &str = "vibeone-history-import [--source desktop-v2] --backup FILE --session ID (--target CHAT_DB --config FILE --project ID --owner ID --title TITLE [--archive-engine codex|claude] | --export NEW_FILE) [--apply --confirm SHA256]\nDesktop v2 archives require --archive-engine for future messages only.\nvibeone-history-import export-group --backup FILE --group UUID --export NEW_FILE.json [--apply --confirm SHA256]\nvibeone-history-import archive-desktop --backup FILE ((--group UUID | --session UUID | --agent-session UUID) --title TITLE | --batch FILE.json) --target CHAT_DB --config FILE --project ID --owner ID [--apply --confirm SHA256]";
const INVALID: &str = "无法验证旧版备份中所选会话的完整性，未导入。";
const TARGET: &str = "请检查离线目标库的版本、项目、权限和本地私人配置。";
const FILE: &str = "请检查文件权限和独立备份，不能使用链接或含附属文件的数据库。";
const MAX_ARCHIVE_ENTRIES: usize = 20_000;
const LIMIT: &str = "会话过大或包含可能敏感的文本，拒绝导入。";
const PAIRS: &str = "无法可靠匹配原始问答，可先预览独立档案导出。";
const CONFIRM: &str = "未确认本次计划或源数据已变化，请重新预览。";
const DUPLICATE: &str = "此旧会话已经导入该数据库。";

fn require(ok: bool, msg: &'static str) -> Result<()> {
    if ok { Ok(()) } else { Err(msg) }
}
fn parse<T: DeserializeOwned>(s: &str) -> Result<T> {
    serde_json::from_str(s).map_err(|_| INVALID)
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn digest(parts: &[&[u8]]) -> String {
    let mut h = Sha256::new();
    for item in parts {
        h.update((item.len() as u64).to_be_bytes());
        h.update(item);
    }
    hex(&h.finalize())
}
fn selected(path: &str) -> Result<PathBuf> {
    let raw = Path::new(path);
    let meta = raw.symlink_metadata().map_err(|_| FILE)?;
    require(meta.is_file(), FILE)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        require(meta.nlink() == 1, FILE)?;
    }
    raw.canonicalize().map_err(|_| FILE)
}
fn private(path: &Path, writable: bool) -> Result<()> {
    require(cfg!(unix), FILE)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let user = rustix::process::geteuid().as_raw();
        let meta = path.symlink_metadata().map_err(|_| FILE)?;
        let dir = path
            .parent()
            .ok_or(FILE)?
            .symlink_metadata()
            .map_err(|_| FILE)?;
        require(
            meta.is_file()
                && meta.uid() == user
                && meta.nlink() == 1
                && (meta.mode() & 0o7777 == 0o600 || (!writable && meta.mode() & 0o7777 == 0o400))
                && dir.is_dir()
                && dir.uid() == user
                && dir.mode() & 0o7777 == 0o700,
            FILE,
        )?;
    }
    Ok(())
}

fn absent(path: &Path) -> bool {
    matches!(path.symlink_metadata(), Err(e) if e.kind()==std::io::ErrorKind::NotFound)
}
fn no_sidecars(path: &Path) -> Result<()> {
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut file = path.as_os_str().to_owned();
        file.push(suffix);
        require(absent(Path::new(&file)), FILE)?;
    }
    Ok(())
}

fn database(path: &Path, write: bool) -> Result<Connection> {
    no_sidecars(path)?;
    let flags = OpenFlags::SQLITE_OPEN_NOFOLLOW | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let db = if write {
        Connection::open_with_flags(path, flags | OpenFlags::SQLITE_OPEN_READ_WRITE)
    } else {
        // Encode every unsafe URI byte so a filename cannot add SQLite parameters.
        let mut uri = String::from("file:");
        for b in path.to_str().ok_or(FILE)?.bytes() {
            if b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'-' | b'.') {
                uri.push(b as char);
            } else {
                uri.push_str(&format!("%{b:02X}"));
            }
        }
        uri.push_str("?mode=ro&immutable=1");
        Connection::open_with_flags(
            uri,
            flags | OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI,
        )
    }
    .map_err(|_| FILE)?;
    db.busy_timeout(std::time::Duration::ZERO)
        .map_err(|_| FILE)?;
    db.set_limit(Limit::SQLITE_LIMIT_LENGTH, 32 << 20)
        .map_err(|_| FILE)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")
        .map_err(|_| FILE)?;
    if !write {
        db.execute_batch("PRAGMA query_only=ON").map_err(|_| FILE)?;
    }
    let safe: bool = db
        .query_row(
            "SELECT NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger')
  OR upper(sql) LIKE 'CREATE VIRTUAL TABLE%')",
            [],
            |r| r.get(0),
        )
        .map_err(|_| FILE)?;
    require(safe, FILE)?;
    Ok(db)
}

fn arguments(
    args: impl IntoIterator<Item = String>,
) -> Result<(BTreeMap<String, String>, Option<String>)> {
    let mut options = BTreeMap::new();
    let mut args = args.into_iter();
    let mut apply = false;
    while let Some(key) = args.next() {
        if key == "--apply" {
            require(!apply, USAGE)?;
            apply = true;
            continue;
        }
        let value = args.next().ok_or(USAGE)?;
        require(
            !value.starts_with("--")
                && !value.trim().is_empty()
                && options.insert(key, value).is_none(),
            USAGE,
        )?;
    }
    let confirmation = options.remove("--confirm");
    require(apply == confirmation.is_some(), CONFIRM)?;
    Ok((options, confirmation))
}
fn export_path(file: &str) -> Result<PathBuf> {
    let raw = Path::new(file);
    let parent = raw
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let path = parent
        .canonicalize()
        .map_err(|_| FILE)?
        .join(raw.file_name().ok_or(FILE)?);
    require(
        path.extension().is_some_and(|ext| ext == "json") && absent(&path),
        FILE,
    )?;
    Ok(path)
}
fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut f = OpenOptions::new();
    f.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        f.mode(0o600);
    }
    let mut file = f.open(path).map_err(|_| FILE)?;
    if file.write_all(bytes).and_then(|_| file.sync_all()).is_err() {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(FILE);
    }
    Ok(())
}

struct Options {
    backup: PathBuf,
    format: Format,
    session: String,
    destination: Destination,
    confirmation: Option<String>,
}
enum Format {
    Indexed,
    Desktop { engine: Option<String> },
}
enum Destination {
    Archive(target::Archive),
    Export(PathBuf),
}
impl Options {
    fn parse(args: impl IntoIterator<Item = String>) -> Result<Self> {
        let (mut options, confirmation) = arguments(args)?;
        let backup = selected(&options.remove("--backup").ok_or(USAGE)?)?;
        let session = options.remove("--session").ok_or(USAGE)?;
        require(
            session.len() <= 128 && !session.contains(char::is_control),
            USAGE,
        )?;
        let destination = if let Some(file) = options.remove("--export") {
            Destination::Export(export_path(&file)?)
        } else {
            let target = selected(&options.remove("--target").ok_or(USAGE)?)?;
            require(backup != target, FILE)?;
            Destination::Archive(target::Archive {
                target,
                config: selected(&options.remove("--config").ok_or(USAGE)?)?,
                project: options.remove("--project").ok_or(USAGE)?,
                owner: options.remove("--owner").ok_or(USAGE)?,
                title: options.remove("--title").ok_or(USAGE)?,
            })
        };
        let format = match options.remove("--source").as_deref() {
            None => Format::Indexed,
            Some("desktop-v2") => {
                let engine = match destination {
                    Destination::Archive(_) => {
                        let value = options.remove("--archive-engine").ok_or(USAGE)?;
                        require(matches!(value.as_str(), "codex" | "claude"), USAGE)?;
                        Some(value)
                    }
                    Destination::Export(_) => None,
                };
                Format::Desktop { engine }
            }
            _ => return Err(USAGE),
        };
        require(options.is_empty(), USAGE)?;
        Ok(Self {
            backup,
            format,
            session,
            destination,
            confirmation,
        })
    }
}
fn run(opts: Options) -> Result<Value> {
    let source = match opts.format {
        Format::Indexed => legacy::read(&opts.backup, &opts.session)?,
        Format::Desktop { engine } => legacy::desktop::read(&opts.backup, &opts.session, engine)?,
    };
    let mut result = json!({"messages":source.messages.len(),"omitted":source.omitted,"applied":opts.confirmation.is_some()});
    if source.desktop_proof.is_some() {
        result["source"] = json!("desktop-v2");
        result["historicalEngineVerified"] = json!(false);
        if matches!(opts.destination, Destination::Archive(_)) {
            result["archiveEngine"] = json!(source.engine);
        }
    }
    match opts.destination {
        Destination::Archive(dst) => dst.import(&source, opts.confirmation, &mut result)?,
        Destination::Export(path) => {
            let bytes = serde_json::to_vec_pretty(
                &json!({"format":"io.vibeone.visible-history.v1","messages":source.messages}),
            )
            .map_err(|_| INVALID)?;
            let fingerprint = digest(&[
                b"export-v1",
                source.confirmation_source(),
                path.as_os_str().as_encoded_bytes(),
                &bytes,
            ]);
            result["mode"] = json!("export");
            result["confirmation"] = json!(fingerprint);
            result["fileSha256"] = json!(hex(&Sha256::digest(&bytes)));
            if let Some(confirm) = opts.confirmation {
                require(confirm == fingerprint, CONFIRM)?;
                write_private(&path, &bytes)?;
            }
        }
    }
    Ok(result)
}
fn main() -> std::process::ExitCode {
    let Ok(args) = env::args_os()
        .skip(1)
        .map(|v| v.into_string())
        .collect::<std::result::Result<Vec<_>, _>>()
    else {
        eprintln!("{USAGE}");
        return std::process::ExitCode::FAILURE;
    };
    if args == ["--help"]
        || args == ["export-group", "--help"]
        || args == ["archive-desktop", "--help"]
    {
        println!("{USAGE}");
        return std::process::ExitCode::SUCCESS;
    }
    let result = if args.first().is_some_and(|key| key == "export-group") {
        group::run(args.into_iter().skip(1))
    } else if args.first().is_some_and(|key| key == "archive-desktop") {
        library::run(args.into_iter().skip(1))
    } else {
        Options::parse(args).and_then(run)
    };
    match result {
        Ok(value) => {
            println!("{value}");
            std::process::ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("{error}");
            std::process::ExitCode::FAILURE
        }
    }
}
