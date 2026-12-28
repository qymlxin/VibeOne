use crate::error::{Error, Result, check, decode};
use axum::http::Uri;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    net::SocketAddr,
};

pub fn hash(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    users: Vec<User>,
    projects: Vec<Project>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct User {
    pub id: String,
    pub name: String,
    key: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Project {
    id: String,
    name: String,
    members: Vec<Member>,
    runner_key: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Member {
    id: String,
    role: Role,
}
#[derive(Deserialize, serde::Serialize, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Admin,
    Member,
    Viewer,
}

pub struct Policy {
    users: HashMap<[u8; 32], User>,
    nodes: HashMap<[u8; 32], String>,
    projects: Vec<Project>,
    pub desktop: bool,
    pub personal_root: Option<std::fs::File>,
    pub origin: String,
    pub host: String,
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 48
        && id.as_bytes()[0].is_ascii_alphabetic()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}
fn valid_name(name: &str) -> bool {
    !name.trim().is_empty() && name.len() <= 240 && !name.contains(char::is_control)
}
impl Policy {
    pub fn load(
        raw: &[u8],
        origin: String,
        listen: SocketAddr,
        get: impl Fn(&str) -> Option<String>,
    ) -> Result<Self> {
        check(listen.ip().is_loopback() && listen.port() > 0)?;
        let url = origin.parse::<Uri>().map_err(|_| Error::Invalid)?;
        let host = url.authority().ok_or(Error::Invalid)?.as_str().to_owned();
        let scheme = url.scheme_str().ok_or(Error::Invalid)?;
        check(
            !host.contains('@')
                && origin == format!("{scheme}://{host}")
                && (scheme == "https"
                    || scheme == "http"
                        && matches!(url.host(), Some("localhost" | "127.0.0.1" | "[::1]"))),
        )?;
        let cfg: Config = decode(raw)?;
        check(!cfg.users.is_empty() && !cfg.projects.is_empty())?;
        let mut digests = HashSet::new();
        let mut secret = |name: &str| -> Result<[u8; 32]> {
            check(
                !name.is_empty()
                    && name.len() <= 128
                    && name.bytes().all(|b| b == b'_' || b.is_ascii_alphanumeric()),
            )?;
            let key = get(name).ok_or(Error::Invalid)?;
            check((32..=4096).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_graphic()))?;
            let digest = hash(key.as_bytes());
            check(digests.insert(digest))?;
            Ok(digest)
        };
        let mut users = HashMap::new();
        let mut nodes = HashMap::new();
        let mut ids = HashSet::new();
        for u in cfg.users {
            check(valid_id(&u.id) && ids.insert(u.id.clone()) && valid_name(&u.name))?;
            users.insert(secret(&u.key)?, u);
        }
        let mut project_ids = HashSet::new();
        for p in &cfg.projects {
            check(
                valid_id(&p.id)
                    && project_ids.insert(&p.id)
                    && valid_name(&p.name)
                    && !p.members.is_empty(),
            )?;
            let mut members = HashSet::new();
            for m in &p.members {
                check(ids.contains(&m.id) && members.insert(&m.id))?;
            }
            if let Some(key) = &p.runner_key {
                nodes.insert(secret(key)?, p.id.clone());
            }
        }
        Ok(Self {
            users,
            nodes,
            projects: cfg.projects,
            desktop: false,
            personal_root: None,
            origin,
            host,
        })
    }
    #[cfg(unix)]
    pub fn personal(&self) -> bool {
        self.users.len() == 1
            && self
                .users
                .values()
                .any(|u| u.id == "owner" && u.key == "CHAT_OWNER")
            && self.projects.len() == 1
            && self.projects[0].id == "VO"
            && self.projects[0].runner_key.as_deref() == Some("CHAT_NODE")
            && matches!(self.projects[0].members.as_slice(),[m] if m.id=="owner"&&m.role==Role::Admin)
    }
    pub fn has_runner(&self, p: &str) -> bool {
        self.nodes.values().any(|id| id == p)
    }
    pub fn projects(&self) -> impl Iterator<Item = &str> {
        self.projects.iter().map(|p| p.id.as_str())
    }
    pub fn node(&self, credential: &[u8; 32], project: &str) -> Result<()> {
        if self.nodes.get(credential).is_some_and(|p| p == project) {
            Ok(())
        } else {
            Err(Error::Unauthorized)
        }
    }
    pub fn user(&self, credential: &[u8; 32]) -> Result<&User> {
        self.users.get(credential).ok_or(Error::Unauthorized)
    }
    pub fn member(&self, u: &User, p: &str) -> Result<Role> {
        self.projects
            .iter()
            .find(|x| x.id == p)
            .and_then(|x| x.members.iter().find(|m| m.id == u.id))
            .map(|m| m.role)
            .ok_or(Error::Forbidden)
    }
    pub fn member_count(&self, p: &str) -> Result<usize> {
        if self.managed(p) {
            return Ok(1);
        }
        self.projects
            .iter()
            .find(|project| project.id == p)
            .map(|project| project.members.len())
            .ok_or(Error::Forbidden)
    }
    pub fn solo_admin(&self, u: &User, p: &str) -> Result<()> {
        if self.projects.iter().any(|project| {
            project.id == p
                && matches!(project.members.as_slice(), [m] if m.id == u.id && m.role == Role::Admin)
        }) {
            Ok(())
        } else {
            Err(Error::Forbidden)
        }
    }
    pub fn default_name(&self) -> &str {
        &self.projects[0].name
    }
    pub fn managed(&self, p: &str) -> bool {
        self.personal_root.is_some() && crate::projects::valid_id(p)
    }
    pub fn project_role(&self, db: &rusqlite::Connection, user: &User, p: &str) -> Result<Role> {
        if self.managed(p) {
            crate::projects::name(db, &user.id, p)?;
            Ok(Role::Admin)
        } else {
            self.member(user, p)
        }
    }
    pub fn device_identity(
        &self,
        db: &rusqlite::Connection,
        owner: &str,
        p: &str,
    ) -> Result<([u8; 32], String)> {
        let (credential, _) = self
            .users
            .iter()
            .find(|(_, u)| u.id == owner)
            .ok_or(Error::Unauthorized)?;
        let (name, role) = if self.managed(p) {
            (
                crate::projects::name(db, owner, p).map_err(|_| Error::Unauthorized)?,
                Role::Admin,
            )
        } else {
            let project = self
                .projects
                .iter()
                .find(|x| x.id == p)
                .ok_or(Error::Unauthorized)?;
            let role = project
                .members
                .iter()
                .find(|m| m.id == owner)
                .ok_or(Error::Unauthorized)?
                .role;
            (project.name.clone(), role)
        };
        let role = match role {
            Role::Admin => "admin",
            Role::Member => "member",
            Role::Viewer => "viewer",
        };
        let binding = Sha256::new()
            .chain_update(b"vo-device-v1\0")
            .chain_update(format!("{}\0{p}\0{owner}\0{role}\0", self.origin))
            .chain_update(credential)
            .finalize();
        Ok((binding.into(), name))
    }
    pub fn assigned<'a>(&'a self, u: &'a User) -> impl Iterator<Item = (&'a str, &'a str, Role)> {
        self.projects.iter().filter_map(move |p| {
            let member = p.members.iter().find(|m| m.id == u.id)?;
            Some((p.id.as_str(), p.name.as_str(), member.role))
        })
    }
    pub fn me(&self, u: &User) -> Value {
        let projects: Vec<_> = self
            .assigned(u)
            .map(|(id, name, role)| json!({"id":id,"name":name,"role":role}))
            .collect();
        json!({"host":"local","user":{"id":u.id,"name":u.name},"projects":projects})
    }
}
