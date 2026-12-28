//! Write a fixed sample through the pinned parent. Publish the complete
//! directory once, without ever replacing a competing file or directory.
use super::*;
use rustix::fs::{AtFlags, Mode, OFlags, RenameFlags, mkdirat, openat, renameat_with, unlinkat};
use std::{fs::File, io::Write, path::Component};
use uuid::Uuid;

const MODULE: &[u8] = include_bytes!("../../../templates/app.mjs");
const TYPES: &[u8] = include_bytes!("../../../templates/app-types.d.ts");
const DEST: &str =
    "Use a new App directory under an existing, trusted absolute parent. No links or replacement.";
const WRITE: &str = "Could not create the private App example.";
const SYNC: &str =
    "The new App exists but directory sync failed. Inspect storage before continuing.";

fn write(dir: &File, name: &str, bytes: &[u8]) -> Result<()> {
    let fd = openat(
        dir,
        name,
        OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC | OFlags::NOFOLLOW,
        Mode::RUSR | Mode::WUSR,
    )
    .map_err(|_| WRITE)?;
    let mut file = File::from(fd);
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|_| WRITE)
}

fn publish(path: &Path, raw: &[u8]) -> Result<()> {
    let name = path.file_name().ok_or(DEST)?;
    if !path.is_absolute()
        || name.as_encoded_bytes().starts_with(b".")
        || path.components().any(|part| match part {
            Component::RootDir => false,
            Component::Normal(name) => name.to_string_lossy().chars().any(view::control),
            _ => true,
        })
    {
        return Err(DEST);
    }
    let parent = Directory::open(path.parent().ok_or(DEST)?)?.handle;
    let scratch = format!(".vo-app-{}", Uuid::new_v4());
    mkdirat(&parent, scratch.as_str(), Mode::RWXU).map_err(|_| WRITE)?;
    let result = populate(&parent, &scratch, name, raw);
    if result.is_err() {
        let _ = unlinkat(&parent, scratch.as_str(), AtFlags::REMOVEDIR);
    }
    result?;
    parent.sync_all().map_err(|_| SYNC)
}

fn populate(parent: &File, scratch: &str, name: &std::ffi::OsStr, raw: &[u8]) -> Result<()> {
    let fd = openat(
        parent,
        scratch,
        OFlags::DIRECTORY | OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW,
        Mode::empty(),
    )
    .map_err(|_| WRITE)?;
    let dir = File::from(fd);
    let inputs = [
        ("plugin.json", raw),
        ("app.mjs", MODULE),
        ("app-types.d.ts", TYPES),
    ];
    let result = (|| {
        for (name, bytes) in inputs {
            write(&dir, name, bytes)?;
        }
        dir.sync_all().map_err(|_| WRITE)?;
        renameat_with(parent, scratch, parent, name, RenameFlags::NOREPLACE).map_err(|_| DEST)
    })();
    if result.is_err() {
        for (name, _) in inputs {
            let _ = unlinkat(&dir, name, AtFlags::empty());
        }
    }
    result
}

pub(crate) fn create(args: &[String]) -> Result<()> {
    let [path, id] = args else {
        return Err(INVALID);
    };
    let mut raw = serde_json::to_vec_pretty(&json!({
        "id":id,"name":"计划草稿","description":"将计划模板插入当前草稿，保留手动发送。",
        "author":"Local","version":"0.1.0","app":"app.mjs","permissions":["composer.write"],
        "commands":[{"id":"draft","title":"插入计划模板"}],
        "panels":[{"id":"guide","title":"模板说明"}]
    }))
    .map_err(|_| MANIFEST)?;
    raw.push(b'\n');
    manifest(&raw)?;
    source(MODULE)?;
    publish(Path::new(path), &raw)?;
    println!(
        "{}",
        json!({"mode":"create","id":id,"permission":"composer.write","executed":false})
    );
    Ok(())
}
