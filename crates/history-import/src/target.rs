//! Destination-specific adapter. No import logic lives inside the Host.
use super::*;
use rusqlite::{TransactionBehavior, params};
use serde::Deserialize;
use uuid::Uuid;

pub struct Archive {
    pub target: PathBuf,
    pub config: PathBuf,
    pub project: String,
    pub owner: String,
    pub title: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    users: Vec<User>,
    projects: Vec<Project>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct User {
    id: String,
    #[serde(rename = "key")]
    _key: String,
    #[serde(rename = "name")]
    _name: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Project {
    id: String,
    members: Vec<Member>,
    #[serde(rename = "name")]
    _name: String,
    #[serde(rename = "runnerKey")]
    _runner_key: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Member {
    id: String,
    role: String,
}

const RECEIPTS:&str="CREATE TABLE IF NOT EXISTS vo_legacy_archives(
 source_hash TEXT PRIMARY KEY,confirmation TEXT NOT NULL,project TEXT NOT NULL,session TEXT NOT NULL,
 FOREIGN KEY(project,session) REFERENCES sessions(project,id)
)";
fn id() -> String {
    Uuid::new_v4().to_string()
}

impl Archive {
    fn private_project(&self) -> Result<()> {
        require(
            legacy::plain(&self.title, 240) && !self.title.contains(char::is_control),
            TARGET,
        )?;
        require(
            self.config.metadata().map_err(|_| TARGET)?.len() <= 2 << 20,
            TARGET,
        )?;
        let config: Config = serde_json::from_slice(&fs::read(&self.config).map_err(|_| TARGET)?)
            .map_err(|_| TARGET)?;
        require(
            config.users.iter().filter(|u| u.id == self.owner).count() == 1,
            TARGET,
        )?;
        let mut projects = config.projects.iter().filter(|p| p.id == self.project);
        let project = projects.next().ok_or(TARGET)?;
        require(
            projects.next().is_none()
                && project.members.len() == 1
                && project.members[0].id == self.owner
                && project.members[0].role == "admin",
            TARGET,
        )
    }
    fn compatible(&self, db: &Connection, identity: &str) -> Result<()> {
        let valid: bool = db
            .query_row(
                "SELECT (SELECT application_id FROM pragma_application_id)=1448035121
    AND (SELECT user_version FROM pragma_user_version)=1
    AND (SELECT count(*) FROM sqlite_schema WHERE type='table'
     AND name IN ('agents','sessions','members','turns','nodes','receipts'))=6
    AND EXISTS(SELECT 1 FROM agents WHERE project=?1 AND id='steward' AND engine='codex')",
                [&self.project],
                |r| r.get(0),
            )
            .map_err(|_| TARGET)?;
        require(valid, TARGET)?;
        let exists:bool=db.query_row(
   "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='vo_legacy_archives')",
   [],|r|r.get(0)).map_err(|_|TARGET)?;
        if exists {
            let known: bool = db
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM vo_legacy_archives WHERE source_hash=?1)",
                    [identity],
                    |r| r.get(0),
                )
                .map_err(|_| TARGET)?;
            require(!known, DUPLICATE)?;
        }
        Ok(())
    }
    pub fn import(
        &self,
        source: &legacy::Source,
        confirm: Option<String>,
        result: &mut Value,
    ) -> Result<()> {
        self.private_project()?;
        let turns = source.pairs()?;
        let latest = turns.iter().map(|v| v.finished).max().ok_or(PAIRS)?;
        let payload = serde_json::to_vec(&turns).map_err(|_| INVALID)?;
        // A different personal database restored to the same path must be reviewed again.
        let meta = self.target.metadata().map_err(|_| TARGET)?;
        let modified = meta
            .modified()
            .map_err(|_| TARGET)?
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| TARGET)?
            .as_nanos();
        #[cfg(unix)]
        let file_id = {
            use std::os::unix::fs::MetadataExt;
            format!("{}-{}-{}-{}", meta.dev(), meta.ino(), meta.len(), modified)
        };
        #[cfg(not(unix))]
        let file_id = format!("{}-{}", meta.len(), modified);
        let plan = digest(&[
            file_id.as_bytes(),
            b"archive-v1",
            source.confirmation_source(),
            &source.revision.to_be_bytes(),
            source.engine.as_bytes(),
            self.target.as_os_str().as_encoded_bytes(),
            self.project.as_bytes(),
            self.owner.as_bytes(),
            self.title.as_bytes(),
            &payload,
        ]);
        result["mode"] = json!("archive");
        result["turns"] = json!(turns.len());
        result["confirmation"] = json!(plan);
        let preview = database(&self.target, false)?;
        self.compatible(&preview, &source.identity)?;
        drop(preview);
        let Some(confirm) = confirm else {
            return Ok(());
        };
        require(confirm == plan, CONFIRM)?;
        let mut db = database(&self.target, true)?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Exclusive)
            .map_err(|_| TARGET)?;
        self.compatible(&tx, &source.identity)?;
        tx.execute_batch(RECEIPTS).map_err(|_| TARGET)?;
        let session = id();
        let agent = id();
        let (label, role) = if source.desktop_proof.is_some() {
            (
                "历史引擎未核验",
                "旧版档案，所选引擎仅供恢复后发送的新消息使用",
            )
        } else {
            ("历史档案", "旧会话档案，无原始执行上下文")
        };
        let name = format!("{label}-{}", &plan[..12]);
        tx.execute(
            "INSERT INTO agents(project,id,name,role,engine) VALUES(?1,?2,?3,?4,?5)",
            params![self.project, agent, name, role, source.engine],
        )
        .map_err(|_| TARGET)?;
        tx.execute("INSERT INTO sessions(project,id,title,updated,count,archived,paused) VALUES(?1,?2,?3,?4,?5,1,1)",
    params![self.project,session,self.title,latest,turns.len() as i64]).map_err(|_|TARGET)?;
        tx.execute(
            "INSERT INTO members(project,session,agent,position) VALUES(?1,?2,?3,0)",
            params![self.project, session, agent],
        )
        .map_err(|_| TARGET)?;
        {
            let mut insert=tx.prepare(
   "INSERT INTO turns(project,session,id,seq,agent,author,text,answer,status,created,updated)
    VALUES(?1,?2,?3,?4,?5,'旧版用户（身份未核验）',?6,?7,?8,?9,?10)").map_err(|_|TARGET)?;
            for (seq, item) in turns.into_iter().enumerate() {
                insert
                    .execute(params![
                        self.project,
                        session,
                        id(),
                        seq as i64 + 1,
                        agent,
                        item.prompt,
                        item.answer,
                        item.state,
                        item.created,
                        item.finished
                    ])
                    .map_err(|_| TARGET)?;
            }
        }
        tx.execute("INSERT INTO vo_legacy_archives(source_hash,confirmation,project,session) VALUES(?1,?2,?3,?4)",
   params![source.identity,plan,self.project,session]).map_err(|_|TARGET)?;
        tx.commit().map_err(|_| TARGET)?;
        result["sessionId"] = json!(session);
        Ok(())
    }
}
