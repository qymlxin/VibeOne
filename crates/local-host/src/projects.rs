//! Additional workspaces exist only in an explicitly opened personal directory.
//! Authorization is checked inside the same SQLite transaction as the operation.
use crate::{
    Host, commands,
    config::{Policy, User, hash},
    error::{Error, Result, check, conflict_if, decode},
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

pub fn install(db: &Connection, policy: &Policy) -> Result<()> {
    if policy.personal_root.is_none() {
        return Ok(());
    }
    db.execute_batch(include_str!("projects.sql"))?;
    let mut q = db.prepare("SELECT runner FROM vo_personal_projects")?;
    for digest in q.query_map([], |r| r.get::<_, Vec<u8>>(0))? {
        let key: [u8; 32] = digest?.try_into().map_err(|_| Error::Invalid)?;
        check(policy.user(&key).is_err() && policy.node(&key, "VO").is_err())?;
    }
    Ok(())
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 33
        && id.starts_with('P')
        && id[1..]
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

pub fn name(db: &Connection, owner: &str, project: &str) -> Result<String> {
    db.query_row(
        "SELECT name FROM vo_personal_projects WHERE owner=?1 AND id=?2 AND archived=0",
        params![owner, project],
        |r| r.get(0),
    )
    .optional()?
    .ok_or(Error::Forbidden)
}

pub fn node(db: &Connection, policy: &Policy, project: &str, key: &[u8; 32]) -> Result<()> {
    let registered: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM vo_personal_projects
        WHERE id=?1 AND owner='owner' AND archived=0 AND runner=?2)",
        params![project, key],
        |r| r.get(0),
    )?;
    if !registered {
        return Err(Error::Unauthorized);
    }
    #[cfg(unix)]
    if let Some(root) = &policy.personal_root {
        return crate::personal::check_node_key(root, project, key);
    }
    let _ = policy;
    Err(Error::Unauthorized)
}

pub fn profile(db: &Connection, policy: &Policy, user: &User) -> Result<Value> {
    let mut profile = policy.me(user);
    if policy.personal_root.is_none() {
        return Ok(profile);
    }
    let mut q = db.prepare_cached(
        "SELECT id,name FROM vo_personal_projects
         WHERE owner=?1 AND archived=0 ORDER BY created,id",
    )?;
    let projects = profile["projects"]
        .as_array_mut()
        .ok_or(Error::Unavailable)?;
    for item in q.query_map([&user.id], |r| {
        Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"role":"admin"}))
    })? {
        projects.push(item?);
    }
    profile["personalProjects"] = json!(true);
    Ok(profile)
}

fn list(db: &Connection, owner: &str) -> Result<Value> {
    let mut q = db.prepare_cached(
        "SELECT id,name,archived,revision FROM vo_personal_projects
        WHERE owner=?1 ORDER BY archived,created DESC,id",
    )?;
    let projects = q
        .query_map([owner], |r| {
            Ok(json!({
                "id":r.get::<_,String>(0)?, "name":r.get::<_,String>(1)?,
                "archived":r.get::<_,bool>(2)?, "revision":r.get::<_,i64>(3)?
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"projects":projects}))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Action {
    Create {
        name: String,
    },
    Rename {
        id: String,
        name: String,
        revision: i64,
    },
    Archive {
        id: String,
        revision: i64,
    },
    Restore {
        id: String,
        revision: i64,
    },
}

fn folded(name: &str, default: &str) -> Result<String> {
    check(!name.is_empty() && name.trim()==name && name.chars().count()<=120 &&
        !name.chars().any(|c| c.is_control() ||
            matches!(c,'\u{061c}'|'\u{200b}'..='\u{200f}'|'\u{2028}'..='\u{202e}'|'\u{2060}'..='\u{206f}'|'\u{feff}')))?;
    let value = name.to_lowercase();
    conflict_if(value == default.to_lowercase())?;
    Ok(value)
}
fn update(db: &Connection, user: &User, default: &str, action: Action) -> Result<String> {
    let (id, revision, rename, restore) = match action {
        Action::Rename { id, name, revision } => (id, revision, Some(name), false),
        Action::Archive { id, revision } => (id, revision, None, false),
        Action::Restore { id, revision } => (id, revision, None, true),
        Action::Create { .. } => return Err(Error::Invalid),
    };
    check(valid_id(&id) && revision > 0)?;
    let (actual, archived): (i64, bool) = db.query_row(
        "SELECT revision,archived FROM vo_personal_projects WHERE id=?1 AND owner=?2",
        params![id, user.id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    conflict_if(actual != revision || archived != restore)?;
    if let Some(name) = rename {
        let key = folded(&name, default)?;
        db.execute(
            "UPDATE vo_personal_projects SET name=?1,folded=?2,revision=revision+1 WHERE id=?3",
            params![name, key, id],
        )?;
    } else {
        if !restore {
            let busy: bool = db.query_row(
                "SELECT EXISTS(SELECT 1 FROM turns INDEXED BY heads WHERE project=?1 AND status='queued')
                OR EXISTS(SELECT 1 FROM turns INDEXED BY single_lease WHERE project=?1 AND lease IS NOT NULL)",
                [&id],
                |r| r.get(0),
            )?;
            conflict_if(busy)?;
            db.execute("DELETE FROM vo_devices WHERE project=?1", [&id])?;
            db.execute("DELETE FROM nodes WHERE project=?1", [&id])?;
        }
        db.execute(
            "UPDATE vo_personal_projects SET archived=?1,revision=revision+1 WHERE id=?2",
            params![!restore, id],
        )?;
    }
    Ok(id)
}

pub fn manage(
    host: &Host,
    user: &User,
    key: Option<&str>,
    data: &[u8],
    get: bool,
) -> Result<Value> {
    let root = host.policy.personal_root.as_ref().ok_or(Error::Forbidden)?;
    host.policy.solo_admin(user, "VO")?;
    if get {
        check(key.is_none())?;
        return host.transaction(|db, _| list(db, &user.id));
    }
    let receipt = key
        .filter(|key| commands::uuid(key))
        .ok_or(Error::Invalid)?
        .to_ascii_lowercase();
    let content = hash(data);
    let default = host.policy.default_name();
    #[cfg(unix)]
    let mut prepared = None;
    let result = host.transaction(|db, now| {
        let previous = db
            .query_row(
                "SELECT fingerprint,project FROM vo_personal_project_receipts
            WHERE owner=?1 AND receipt=?2",
                params![user.id, receipt],
                |r| Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?;
        if let Some((fingerprint, id)) = previous {
            conflict_if(fingerprint != content)?;
            return Ok(json!({"id":id}));
        }
        let action: Action = decode(data)?;
        let archive = matches!(action, Action::Archive { .. });
        let id = if let Action::Create { name } = action {
            let folded = folded(&name, default)?;
            let id = format!("P{}", Uuid::new_v4().simple());
            #[cfg(unix)]
            let digest = {
                let key = crate::personal::prepare_key(root, &id)?;
                let digest = key.digest;
                check(
                    host.policy.user(&digest).is_err() && host.policy.node(&digest, "VO").is_err(),
                )?;
                prepared = Some(key);
                digest
            };
            #[cfg(not(unix))]
            let digest: [u8; 32] = {
                let _ = root;
                Err(Error::Forbidden)?
            };
            db.execute(
                "INSERT INTO vo_personal_projects(id,owner,name,folded,runner,created)
                VALUES(?1,?2,?3,?4,?5,?6)",
                params![id, user.id, name, folded, digest, now],
            )?;
            db.execute(
                "INSERT INTO agents(project,id,name,role,engine)
                VALUES(?1,'steward','管家','项目协调','codex')",
                [&id],
            )?;
            id
        } else {
            update(db, user, default, action)?
        };
        if archive && host.policy.desktop {
            crate::desktop::revoke(db, Some(&id), now)?;
        }
        db.execute(
            "INSERT INTO vo_personal_project_receipts(owner,receipt,fingerprint,project)
           VALUES(?1,?2,?3,?4)",
            params![user.id, receipt, content, id],
        )?;
        Ok(json!({"id":id}))
    });
    #[cfg(unix)]
    if result.is_ok()
        && let Some(key) = prepared
    {
        key.publish();
    }
    result
}

#[cfg(all(test, unix))]
#[path = "projects_tests.rs"]
mod tests;
