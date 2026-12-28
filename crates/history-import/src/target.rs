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
    key: String,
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
    runner_key: Option<String>,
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

#[derive(PartialEq)]
pub struct Scope {
    pub proof: String,
    project: String,
    registered: bool,
}

fn default_personal(config: &Config) -> bool {
    matches!(config.users.as_slice(),[u] if u.id=="owner" && u.key=="CHAT_OWNER")
        && matches!(config.projects.as_slice(),[p] if p.id=="VO"
            && p.runner_key.as_deref()==Some("CHAT_NODE")
            && matches!(p.members.as_slice(),[m] if m.id=="owner" && m.role=="admin"))
}

pub fn private_config(
    target: &Path,
    config_path: &Path,
    project_id: &str,
    owner: &str,
) -> Result<Scope> {
    require(
        group::safe_text(project_id, 256, false) && group::safe_text(owner, 256, false),
        TARGET,
    )?;
    require(
        config_path.metadata().map_err(|_| TARGET)?.len() <= 2 << 20,
        TARGET,
    )?;
    let raw = fs::read(config_path).map_err(|_| TARGET)?;
    let config: Config = serde_json::from_slice(&raw).map_err(|_| TARGET)?;
    require(
        config.users.iter().filter(|u| u.id == owner).count() == 1,
        TARGET,
    )?;
    let mut projects = config.projects.iter().filter(|p| p.id == project_id);
    let registered = if let Some(project) = projects.next() {
        require(
            projects.next().is_none()
                && matches!(project.members.as_slice(),[m] if m.id==owner && m.role=="admin"),
            TARGET,
        )?;
        false
    } else {
        // Only the standard private-directory layout can extend its original
        // project through this registry. Do not inspect any key file.
        require(
            owner == "owner"
                && default_personal(&config)
                && project_id.len() == 33
                && project_id.starts_with('P')
                && project_id[1..]
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                && config_path.file_name().is_some_and(|n| n == "host.json")
                && target == config_path.with_file_name("chat.sqlite"),
            TARGET,
        )?;
        private(config_path, true)?;
        private(target, true)?;
        true
    };
    Ok(Scope {
        proof: digest(&[config_path.as_os_str().as_encoded_bytes(), &raw]),
        project: project_id.to_owned(),
        registered,
    })
}

impl Scope {
    pub fn check(&self, db: &Connection) -> Result<()> {
        if self.registered {
            let (owner, archived): (String, i64) = db
                .query_one(
                    "SELECT owner,archived FROM vo_personal_projects WHERE id=?1 COLLATE BINARY",
                    [&self.project],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .map_err(|_| TARGET)?;
            require(owner == "owner" && archived == 0, TARGET)?;
        }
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
        require(valid, TARGET)
    }
}

pub fn unused(db: &Connection, identity: &str) -> Result<()> {
    for table in ["vo_legacy_archives", "vo_library"] {
        let exists: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?1)",
                [table],
                |r| r.get(0),
            )
            .map_err(|_| TARGET)?;
        if exists {
            let known: bool = db
                .query_row(
                    &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE source_hash=?1)"),
                    [identity],
                    |r| r.get(0),
                )
                .map_err(|_| TARGET)?;
            require(!known, DUPLICATE)?;
        }
    }
    Ok(())
}

pub fn file_id(path: &Path) -> Result<String> {
    // A different personal database restored to the same path must be reviewed again.
    let meta = path.metadata().map_err(|_| TARGET)?;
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

    Ok(file_id)
}

impl Archive {
    pub fn import(
        &self,
        source: &legacy::Source,
        confirm: Option<String>,
        result: &mut Value,
    ) -> Result<()> {
        require(
            legacy::plain(&self.title, 240) && !self.title.contains(char::is_control),
            TARGET,
        )?;
        let scope = private_config(&self.target, &self.config, &self.project, &self.owner)?;
        let turns = source.pairs()?;
        let latest = turns.iter().map(|v| v.finished).max().ok_or(PAIRS)?;
        let payload = serde_json::to_vec(&turns).map_err(|_| INVALID)?;
        let revision = file_id(&self.target)?;
        let plan = digest(&[
            revision.as_bytes(),
            scope.proof.as_bytes(),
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
        scope.check(&preview)?;
        unused(&preview, &source.identity)?;
        drop(preview);
        let Some(confirm) = confirm else {
            return Ok(());
        };
        require(confirm == plan, CONFIRM)?;
        let mut db = database(&self.target, true)?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Exclusive)
            .map_err(|_| TARGET)?;
        require(
            private_config(&self.target, &self.config, &self.project, &self.owner)? == scope
                && file_id(&self.target)? == revision,
            CONFIRM,
        )?;
        scope.check(&tx)?;
        unused(&tx, &source.identity)?;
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
