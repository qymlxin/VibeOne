//! Preserve verified content as read-only documents. Never create execution
//! turns, infer a reply target, import credentials or follow an asset path.
use super::*;
use rusqlite::{TransactionBehavior, params};
use serde::Serialize;
use uuid::Uuid;

#[derive(Serialize)]
struct Entry {
    kind: String,
    timestamp: i64,
    sender: String,
    sender_index: usize,
    text: String,
    bytes: usize,
}

#[derive(Serialize)]
struct Document {
    kind: &'static str,
    title: String,
    updated: i64,
    source_hash: String,
    proof: String,
    omitted: usize,
    entries: Vec<Entry>,
}

impl Document {
    fn group(db: &Connection, id: &str, title: String) -> Result<Self> {
        let group = group::transcript(db, id)?;
        let entries = group
            .messages
            .into_iter()
            .map(|msg| Entry {
                kind: msg.sender_kind,
                timestamp: msg.timestamp,
                sender: msg.sender_name,
                sender_index: msg.sender_index,
                bytes: msg.content.len(),
                text: msg.content,
            })
            .collect();
        Ok(Self {
            kind: "group",
            title,
            updated: group.updated,
            source_hash: digest(&[b"vibeone-group-v2-2820a8a", id.as_bytes()]),
            proof: group.proof,
            omitted: 0,
            entries,
        })
    }

    fn save(&self, db: &Connection, project: &str, owner: &str) -> Result<()> {
        let archive = Uuid::new_v4().to_string();
        db.execute(
            "INSERT INTO vo_library(id,project,owner,title,kind,updated,count,source_hash)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![
                archive,
                project,
                owner,
                self.title,
                self.kind,
                self.updated,
                self.entries.len() as i64,
                self.source_hash
            ],
        )
        .map_err(|_| TARGET)?;
        let mut stmt = db.prepare(
            "INSERT INTO vo_library_entries(archive,seq,kind,timestamp,sender,sender_index,text,bytes)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
        ).map_err(|_| TARGET)?;
        for (i, entry) in self.entries.iter().enumerate() {
            stmt.execute(params![
                archive,
                i as i64 + 1,
                entry.kind,
                entry.timestamp,
                entry.sender,
                entry.sender_index as i64,
                entry.text,
                entry.bytes as i64
            ])
            .map_err(|_| TARGET)?;
        }
        Ok(())
    }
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

struct Location {
    backup: PathBuf,
    target: PathBuf,
    config: PathBuf,
    project: String,
    owner: String,
}

impl Location {
    fn verify(&self) -> Result<Vec<u8>> {
        require(
            self.backup != self.target && self.config != self.target && self.backup != self.config,
            FILE,
        )?;
        private(&self.backup, false)?;
        private(&self.target, true)?;
        private(&self.config, false)?;
        no_sidecars(&self.backup)?;
        require(
            self.backup.metadata().map_err(|_| FILE)?.len() <= 512 << 20,
            LIMIT,
        )?;
        target::private_config(&self.config, &self.project, &self.owner)
    }

    fn save(
        &self,
        docs: &[Document],
        confirmation: Option<String>,
        file_id: &str,
        cfg: &[u8],
    ) -> Result<String> {
        let revision = target::file_id(&self.target)?;
        let plan = digest(&[
            b"vo-library-v1",
            revision.as_bytes(),
            cfg,
            self.backup.as_os_str().as_encoded_bytes(),
            file_id.as_bytes(),
            self.target.as_os_str().as_encoded_bytes(),
            self.config.as_os_str().as_encoded_bytes(),
            self.owner.as_bytes(),
            self.project.as_bytes(),
            &serde_json::to_vec(&docs).map_err(|_| INVALID)?,
        ]);
        let preview = database(&self.target, false)?;
        for doc in docs {
            target::compatible(&preview, &self.project, &doc.source_hash)?;
        }
        drop(preview);
        let Some(confirm) = confirmation else {
            return Ok(plan);
        };
        require(confirm == plan, CONFIRM)?;
        let mut db = database(&self.target, true)?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Exclusive)
            .map_err(|_| TARGET)?;
        require(
            self.verify()? == cfg
                && target::file_id(&self.backup)? == file_id
                && target::file_id(&self.target)? == revision,
            CONFIRM,
        )?;
        tx.execute_batch(include_str!("library.sql"))
            .map_err(|_| TARGET)?;
        for doc in docs {
            target::compatible(&tx, &self.project, &doc.source_hash)?;
            doc.save(&tx, &self.project, &self.owner)?;
        }
        tx.commit().map_err(|_| TARGET)?;
        Ok(plan)
    }
}

pub fn run(args: impl IntoIterator<Item = String>) -> Result<Value> {
    let (mut flags, confirmation) = arguments(args)?;
    let dst = Location {
        backup: selected(&flags.remove("--backup").ok_or(USAGE)?)?,
        target: selected(&flags.remove("--target").ok_or(USAGE)?)?,
        config: selected(&flags.remove("--config").ok_or(USAGE)?)?,
        project: flags.remove("--project").ok_or(USAGE)?,
        owner: flags.remove("--owner").ok_or(USAGE)?,
    };
    let id = flags.remove("--group").ok_or(USAGE)?;
    let title = flags.remove("--title").ok_or(USAGE)?;
    require(
        flags.is_empty() && group::safe_text(&title, 240, false),
        USAGE,
    )?;
    let cfg = dst.verify()?;
    let file_id = target::file_id(&dst.backup)?;
    let source = database(&dst.backup, false)?;
    let docs = [Document::group(&source, &id, title)?];
    drop(source);
    no_sidecars(&dst.backup)?;
    require(target::file_id(&dst.backup)? == file_id, CONFIRM)?;
    let applied = confirmation.is_some();
    let proof = dst.save(&docs, confirmation, &file_id, &cfg)?;
    Ok(json!({
        "mode":"archive-desktop","source":"desktop-v2","applied":applied,"confirmation":proof,
        "documents":1,"groups":1,"messages":docs[0].entries.len(),"attachments":0,"artifacts":0,"omitted":0
    }))
}
