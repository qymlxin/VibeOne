//! Queue edits compare the exact reviewed state at the Host. A conflict
//! requires a fresh read. Never simulate a dispatch by looping over sends.
use super::*;
use std::{collections::HashSet, fmt::Write};

#[derive(Deserialize)]
struct Queue {
    items: Vec<Item>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    id: String,
    seq: u64,
    agent_id: String,
    text: String,
    editable: bool,
}

// Print a copyable JSON string even when a prompt contains a newline or
// directional controls. All terminal control characters are in the BMP.
fn quoted(text: &str) -> Result<String> {
    let mut value = String::new();
    for c in serde_json::to_string(text).map_err(|_| INVALID)?.chars() {
        if view::control(c) {
            write!(value, "\\u{:04x}", c as u32).map_err(|_| INVALID)?;
        } else {
            value.push(c);
        }
    }
    Ok(value)
}

pub(crate) async fn show(client: &Client, id: &str) -> Result<()> {
    uuid(id)?;
    let queue: Queue = client
        .host
        .get(&format!("{}/resources/queue/{id}", client.base))
        .await?;
    let mut seen = HashSet::new();
    if queue.items.len() > 20
        || queue.items.iter().any(|item| {
            uuid(&item.id).is_err()
                || item.seq == 0
                || !agent(&item.agent_id)
                || !seen.insert(&item.id)
                || valid(&item.text, 32000).is_err()
        })
    {
        return Err("Invalid queue response.");
    }
    if queue.items.is_empty() {
        println!("Queue empty.");
    }
    for (i, item) in queue.items.iter().enumerate() {
        println!(
            "{}  {}  #{}  {}  {}  {}",
            i + 1,
            item.id,
            item.seq,
            item.agent_id,
            if item.editable && client.write {
                "editable"
            } else {
                "locked"
            },
            quoted(&item.text)?
        );
    }
    Ok(())
}

fn turns(raw: &str) -> Result<Vec<&str>> {
    let ids: Vec<_> = raw.split(',').collect();
    if !(1..=20).contains(&ids.len())
        || ids
            .iter()
            .enumerate()
            .any(|(i, id)| uuid(id).is_err() || ids[..i].contains(id))
    {
        return Err(INVALID);
    }
    Ok(ids)
}

pub(super) fn order(id: &str, old: &str, new: &str) -> Result<Value> {
    uuid(id)?;
    let previous = turns(old)?;
    let next = turns(new)?;
    if previous.len() != next.len() || next.iter().any(|v| !previous.contains(v)) {
        return Err(INVALID);
    }
    Ok(json!({"type":"session.order","id":id,"previous":previous,"turnIds":next}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    previous: String,
    text: String,
}

pub(super) fn revise(id: &str) -> Result<Value> {
    uuid(id)?;
    // JSON escaping may require six bytes per single-byte control character.
    let change: Edit = serde_json::from_str(&read(384 << 10)?).map_err(|_| INVALID)?;
    valid(&change.previous, 32000)?;
    valid(&change.text, 32000)?;
    Ok(json!({"type":"turn.revise","id":id,"previous":change.previous,"text":change.text}))
}

pub(super) fn dispatch(id: &str, recipients: &str, effort: Option<&str>) -> Result<Value> {
    uuid(id)?;
    let ids = members(recipients)?;
    if !matches!(effort, None | Some("low" | "medium" | "high")) {
        return Err(INVALID);
    }
    let mut value = json!({"type":"turn.dispatch","id":id,"agentIds":ids,"text":read(32000)?});
    if let Some(level) = effort {
        value["effort"] = json!(level);
    }
    Ok(value)
}
