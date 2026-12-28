//! Resolve a reviewed template in this client. Hosts receive one ordinary
//! administrator command. Never create members one by one as a fallback.
use super::*;
use serde::Serialize;
use std::collections::HashSet;
use view::{Actor, Project};

const DATA: &str = include_str!("../../../packages/chat-presets/teams.json");
const BAD: &str = "Invalid bundled team templates.";
const CONFIRM: &str = "Preview this team and confirm the exact project, roles and engines.";

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Preset {
    id: String,
    title: String,
    members: Vec<Member>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Member {
    name: String,
    role: String,
}

fn label(text: &str, max: usize) -> bool {
    (1..=max).contains(&text.len()) && text.trim() == text && !text.chars().any(view::control)
}

fn templates(raw: &str) -> Result<Vec<Preset>> {
    let presets: Vec<Preset> = serde_json::from_str(raw).map_err(|_| BAD)?;
    let mut ids = HashSet::new();
    for p in &presets {
        let mut names = HashSet::new();
        if !valid_project(&p.id)
            || !ids.insert(&p.id)
            || !label(&p.title, 240)
            || !(2..=8).contains(&p.members.len())
            || p.members
                .iter()
                .any(|m| !label(&m.name, 64) || !label(&m.role, 2048) || !names.insert(&m.name))
        {
            return Err(BAD);
        }
    }
    if presets.is_empty() {
        return Err(BAD);
    }
    Ok(presets)
}

pub(super) fn list() -> Result<()> {
    let presets = templates(DATA)?;
    println!(
        "{}",
        serde_json::to_string_pretty(&presets).map_err(|_| BAD)?
    );
    Ok(())
}

fn create(preset: &Preset, raw: &str) -> Result<Value> {
    let mut engines: Vec<_> = raw.split(',').take(9).collect();
    if engines.len() == 1 {
        engines.resize(preset.members.len(), engines[0]);
    }
    if engines.len() != preset.members.len()
        || engines.iter().any(|e| !matches!(*e, "codex" | "claude"))
    {
        return Err("Choose codex or claude once for the team, or one engine per member in order.");
    }
    let members: Vec<_> = preset
        .members
        .iter()
        .zip(engines)
        .map(|(m, engine)| json!({"name":m.name,"role":m.role,"engine":engine}))
        .collect();
    Ok(json!({"type":"team.create","title":preset.title,"members":members}))
}

pub(super) async fn run(
    client: &Client,
    access: &Project,
    user: Option<&Actor>,
    args: &[String],
    retry: Option<Uuid>,
) -> Result<()> {
    if access.role != "admin" {
        return Err("Only project administrators can create teams.");
    }
    let actor = user.filter(|u| valid_project(&u.id)).ok_or(INVALID)?;
    let [id, engines, flags @ ..] = args else {
        return Err(INVALID);
    };
    let confirmation = match flags {
        [] if retry.is_none() => None,
        [apply, option, digest] if apply == "--apply" && option == "--confirm" => Some(digest),
        _ => return Err(CONFIRM),
    };
    let preset = templates(DATA)?
        .into_iter()
        .find(|p| &p.id == id)
        .ok_or("Unknown preset. Run vibeone-chat team list.")?;
    let command = create(&preset, engines)?;
    let mut plan = json!({
        "mode":"team","preset":id,"origin":client.host.origin(),"actor":actor.id,
        "project":access.id,"command":command,"defaultRecipient":preset.members[0].name,
        "newAgents":preset.members.len(),"newConversations":1,"newTurns":0,"applied":false
    });
    let bytes = serde_json::to_vec(&plan).map_err(|_| INVALID)?;
    let digest = digest(&bytes);
    let Some(confirmed) = confirmation else {
        plan["confirmation"] = Value::String(digest);
        println!(
            "{}",
            serde_json::to_string_pretty(&plan).map_err(|_| INVALID)?
        );
        return Ok(());
    };
    if confirmed != &digest {
        return Err(CONFIRM);
    }
    client
        .submit(retry.unwrap_or_else(Uuid::new_v4), &command)
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_bundled_templates_and_controls() {
        let templates_json: Value = serde_json::from_str(DATA).unwrap();
        let item = &templates_json[0];
        let mut repeated = item.clone();
        repeated["members"][2] = repeated["members"][0].clone();
        let mut injected = item.clone();
        injected["members"][0]["role"] = json!("Review\u{202e}");
        let mut oversized = item.clone();
        oversized["members"][0]["name"] = json!("字".repeat(22));
        for bad in [
            json!([]),
            json!([item, item]),
            json!([repeated]),
            json!([injected]),
            json!([oversized]),
        ] {
            assert!(templates(&bad.to_string()).is_err());
        }
    }
}
