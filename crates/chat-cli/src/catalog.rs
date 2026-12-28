//! Read only the staged metadata shared with the Web client. An on-disk
//! package or digest is never proof of activation in a different client.
pub(crate) mod author;
mod files;
pub(crate) mod offline;
mod signature;
use super::*;
use std::collections::HashSet;

pub(crate) const PATH: &str = "/assets/apps/catalog.json";
pub(crate) const MISSING: &str = "No public App catalog is staged.";

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Catalog {
    #[serde(deserialize_with = "Option::deserialize")]
    project: Option<String>,
    apps: Vec<Bundle>,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Bundle {
    digest: String,
    manifest: Manifest,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Manifest {
    id: String,
    name: String,
    description: String,
    version: String,
    author: String,
    app: String,
    permissions: [String; 1],
    commands: Vec<Item>,
    panels: Vec<Item>,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Item {
    id: String,
    title: String,
}

fn valid_id(s: &str) -> bool {
    s.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn label(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.trim().encode_utf16().count() <= max
}

fn items(rows: &[Item]) -> bool {
    let mut ids = HashSet::new();
    rows.iter().all(|item| {
        valid_id(&item.id) && item.id.len() <= 48 && ids.insert(&item.id) && label(&item.title, 60)
    })
}

impl Manifest {
    fn valid(&self) -> bool {
        let m = self;
        m.id.len() <= 120
            && m.id.contains('.')
            && m.id.split('.').all(valid_id)
            && label(&m.name, 64)
            && label(&m.description, 280)
            && label(&m.author, 80)
            && m.version.len() <= 40
            && m.version.split('.').count() == 3
            && m.version
                .split('.')
                .all(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
            && m.app == "app.mjs"
            && matches!(
                m.permissions[0].as_str(),
                "selection.read"
                    | "composer.write"
                    | "activity.read"
                    | "storage.local"
                    | "insights.read"
            )
            && (1..=10).contains(&m.commands.len())
            && items(&m.commands)
            && m.panels.len() <= 8
            && items(&m.panels)
    }
}

impl Bundle {
    fn valid(&self) -> bool {
        self.digest.len() == 64
            && self
                .digest
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            && self.manifest.valid()
    }

    fn show(&self) {
        let m = &self.manifest;
        println!(
            "{}  {}  {}  {}",
            m.id,
            m.version,
            clean(&m.name),
            m.permissions[0]
        );
        println!("  digest={}", self.digest);
        for (kind, items) in [("command", &m.commands), ("panel", &m.panels)] {
            for item in items {
                println!("  {kind} {}  {}", item.id, clean(&item.title));
            }
        }
    }
}

impl Catalog {
    fn valid(&self) -> bool {
        let mut seen = HashSet::new();
        self.project.as_deref().is_none_or(valid_project)
            && self.apps.len() <= 32
            && self
                .apps
                .iter()
                .all(|b| b.valid() && seen.insert(&b.manifest.id))
    }
}

pub(super) async fn show(host: &Host, me: &Me) -> Result<()> {
    let catalog: Catalog = match host.get(PATH).await {
        Ok(catalog) => catalog,
        Err(MISSING) => {
            println!("{MISSING}");
            return Ok(());
        }
        Err(err) => return Err(err),
    };
    if catalog.apps.is_empty()
        || catalog
            .project
            .as_ref()
            .is_some_and(|id| !me.projects.iter().any(|p| p.id == *id))
    {
        println!("No App packages available to your projects.");
        return Ok(());
    }
    if !catalog.valid() {
        return Err("Invalid public App catalog.");
    }
    println!("Staged web packages. Review and activate in the Web client.");
    for bundle in &catalog.apps {
        bundle.show();
    }
    Ok(())
}
