//! Publish immutable bundles through a held directory descriptor. The only
//! replacement is a complete catalog, after all named files are durable.
use super::*;
use crate::catalog::files::FILE;
use rustix::fs::{AtFlags, Mode, OFlags, linkat, openat, renameat, unlinkat};
use std::{
    fs::{File, Permissions},
    io::Write,
    os::unix::fs::{MetadataExt, PermissionsExt},
};
use uuid::Uuid;

const CONFIRM: &str = "Review a fresh publication plan and confirm its exact digest.";
const WRITE: &str =
    "Publication stopped before switching the App catalog. Check the target and review again.";
const SYNC: &str =
    "The App catalog was switched but directory sync failed. Inspect the deployment and storage.";

pub(super) struct Target {
    pub root: Directory,
    dir: Directory,
}

impl Target {
    pub(super) fn open(path: &Path, source: &Directory, apply: bool) -> Result<Self> {
        let root = Directory::open(path)?;
        if root.contains(source)? || source.contains(&root)? {
            return Err(FILE);
        }
        let assets = Directory::open(&root.path.join("assets"))?;
        let dir = Directory::open(&assets.path.join("apps"))?;
        if apply {
            dir.handle
                .try_lock()
                .map_err(|_| "Another App publisher has the destination locked.")?;
        }
        Ok(Self { root, dir })
    }

    pub(super) fn publish(
        &self,
        source: &Directory,
        new: &Catalog,
        raw: &[u8],
        policy: &Policy,
        confirmed: Option<&str>,
        result: &mut Value,
    ) -> Result<()> {
        let prior = self.dir.read("catalog.json".as_ref())?;
        let old = verify(&self.dir, &prior)?;
        let metadata = self.dir.handle.metadata().map_err(|_| FILE)?;
        let token = digest(
            &serde_json::to_vec(&(
                "vibeone-chat-apps-v1",
                &self.root.path,
                metadata.dev(),
                metadata.ino(),
                &source.path,
                digest(&prior),
                digest(raw),
                &policy.principal,
                digest(&policy.signers),
                digest(&policy.signature),
                policy.revoked.as_deref().map(digest),
            ))
            .map_err(|_| FILE)?,
        );

        let mut added = Vec::new();
        let mut updated = Vec::new();
        for item in &new.apps {
            let key = &item.manifest.id;
            match old.apps.iter().find(|b| b.manifest.id == *key) {
                Some(previous) if previous != item || old.project != new.project => {
                    updated.push(key)
                }
                None => added.push(key),
                _ => (),
            }
            let name = format!("{}.mjs", item.digest);
            if let Some(bytes) = self.dir.optional(name.as_ref())?
                && digest(&bytes) != item.digest
            {
                return Err(PACKAGE);
            }
        }
        let removed: Vec<_> = old
            .apps
            .iter()
            .filter(|b| !new.apps.iter().any(|n| n.manifest.id == b.manifest.id))
            .map(|b| &b.manifest.id)
            .collect();
        result["previousProject"] = json!(old.project);
        result["previousSha256"] = json!(digest(&prior));
        result["added"] = json!(added);
        result["updated"] = json!(updated);
        result["removed"] = json!(removed);
        result["confirmation"] = json!(token);
        result["applied"] = json!(confirmed.is_some());
        let Some(confirm) = confirmed else {
            return Ok(());
        };
        if confirm != token {
            return Err(CONFIRM);
        }
        if prior == raw {
            return Ok(());
        }

        let dir = &self.dir.handle;
        for bundle in &new.apps {
            let name = format!("{}.mjs", bundle.digest);
            if self.dir.optional(name.as_ref())?.is_none() {
                let bytes = source.read(name.as_ref())?;
                if digest(&bytes) != bundle.digest {
                    return Err(PACKAGE);
                }
                let file = Pending::new(dir, &bytes)?;
                // A hard link publishes the completed file only if this
                // content-addressed path is still unused.
                linkat(
                    dir,
                    file.name.as_str(),
                    dir,
                    name.as_str(),
                    AtFlags::empty(),
                )
                .map_err(|_| WRITE)?;
            }
        }
        verify(&self.dir, raw)?;
        dir.sync_all().map_err(|_| WRITE)?;
        let file = Pending::new(dir, raw)?;
        if self.dir.read("catalog.json".as_ref())? != prior {
            return Err(CONFIRM);
        }
        renameat(dir, file.name.as_str(), dir, "catalog.json").map_err(|_| WRITE)?;
        dir.sync_all().map_err(|_| SYNC)
    }
}

struct Pending<'a> {
    dir: &'a File,
    name: String,
}

impl<'a> Pending<'a> {
    fn new(dir: &'a File, bytes: &[u8]) -> Result<Self> {
        let name = format!(".catalog-{}", Uuid::new_v4());
        let fd = openat(
            dir,
            name.as_str(),
            OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::WRONLY | OFlags::CLOEXEC,
            Mode::RUSR | Mode::WUSR,
        )
        .map_err(|_| WRITE)?;
        let pending = Self { dir, name };
        let mut file = File::from(fd);
        file.write_all(bytes).map_err(|_| WRITE)?;
        file.set_permissions(Permissions::from_mode(0o644))
            .map_err(|_| WRITE)?;
        file.sync_all().map_err(|_| WRITE)?;
        Ok(pending)
    }
}

impl Drop for Pending<'_> {
    fn drop(&mut self) {
        let _ = unlinkat(self.dir, self.name.as_str(), AtFlags::empty());
    }
}
