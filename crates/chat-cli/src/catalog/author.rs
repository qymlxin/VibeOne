//! Inspect only fixed App source files. Never import, execute, bundle or
//! publish unreviewed code here. Staging and signed release are separate.
mod create;
#[cfg(feature = "app-syntax")]
mod syntax;
use super::{Manifest, files::Directory};
use crate::{INVALID, Result, digest, view};
pub(crate) use create::create;
use serde_json::json;
use std::path::Path;

const MANIFEST: &str =
    "Invalid App manifest. Check the standalone format, contributions and single permission.";
const ENTRY: &str = "Expected a UTF-8 standalone App 0.1 default export with an activate method.";

// Conventional entry markers are hints for authors, never proof of syntax
// or a security check. No JavaScript interpreter runs in this client.
fn source(bytes: &[u8]) -> Result<&str> {
    let text = std::str::from_utf8(bytes).map_err(|_| ENTRY)?;
    if text
        .chars()
        .any(|c| view::control(c) && !matches!(c, '\n' | '\r' | '\t'))
        || !text.contains("export default")
        || !text.contains("apiVersion")
        || !(text.contains("'0.1'") || text.contains("\"0.1\""))
        || !text.contains("activate")
    {
        return Err(ENTRY);
    }
    Ok(text)
}

fn manifest(raw: &[u8]) -> Result<Manifest> {
    let m: Manifest = serde_json::from_slice(raw).map_err(|_| MANIFEST)?;
    if !m.valid() {
        return Err(MANIFEST);
    }
    Ok(m)
}

pub(crate) fn check(args: &[String]) -> Result<()> {
    let (path, strict) = match args {
        [path] => (path, false),
        [path, flag] if flag == "--syntax" => (path, true),
        _ => return Err(INVALID),
    };
    #[cfg(not(feature = "app-syntax"))]
    if strict {
        return Err("Syntax checks require the optional app-syntax build feature.");
    }
    let dir = Directory::open(Path::new(path))?;
    let raw = dir.source("plugin.json", 16 << 10)?;
    let m = manifest(&raw)?;
    let bytes = dir.source("app.mjs", 256 << 10)?;
    let module = source(&bytes)?;
    #[cfg(feature = "app-syntax")]
    if strict {
        syntax::validate(module, &m)?;
    }
    let report = json!({
        "mode":"check","id":m.id,"version":m.version,"permission":m.permissions[0],
        "commands":m.commands.iter().map(|item| &item.id).collect::<Vec<_>>(),
        "panels":m.panels.iter().map(|item| &item.id).collect::<Vec<_>>(),
        "sourceBytes":module.len(),"sourceSha256":digest(&bytes),"manifestSha256":digest(&raw),
        "syntaxChecked":strict,"executed":false
    });
    println!("{report}");
    Ok(())
}
