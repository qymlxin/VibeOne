//! Validated Host commands. Read prompts and roles from bounded stdin only.
pub(crate) mod queue;
use super::*;

pub(super) fn writable(name: &str) -> bool {
    matches!(
        name,
        "new"
            | "send"
            | "rename"
            | "members"
            | "pin"
            | "unpin"
            | "archive"
            | "restore"
            | "reset"
            | "pause"
            | "resume"
            | "cancel"
            | "clear"
            | "dispatch"
            | "order"
            | "revise"
            | "agent-new"
            | "agent-edit"
            | "agent-remove"
    )
}

fn label(value: &str, max: usize) -> Result<&str> {
    if value.trim().is_empty() || value.len() > max || clean(value) != value {
        return Err(INVALID);
    }
    Ok(value)
}

fn read(max: usize) -> Result<String> {
    let mut value = String::new();
    io::stdin()
        .take(max as u64 + 1)
        .read_to_string(&mut value)
        .map_err(|_| INVALID)?;
    valid(&value, max)?;
    Ok(value)
}

fn valid(value: &str, max: usize) -> Result<()> {
    if value.trim().is_empty() || value.len() > max || value.contains('\0') {
        return Err(INVALID);
    }
    Ok(())
}

fn members(raw: &str) -> Result<Vec<&str>> {
    let ids: Vec<_> = raw.split(',').collect();
    if !(1..=8).contains(&ids.len())
        || ids
            .iter()
            .enumerate()
            .any(|(i, id)| !agent(id) || ids[..i].contains(id))
    {
        return Err(INVALID);
    }
    Ok(ids)
}

pub(super) fn message(session: &str, who: &str, body: &str) -> Result<Value> {
    uuid(session)?;
    if !agent(who) {
        return Err(INVALID);
    }
    valid(body, 32000)?;
    Ok(json!({"type":"turn.send","id":session,"agentId":who,"text":body}))
}

pub(super) fn new_session(ids: &str, title: &str) -> Result<Value> {
    Ok(json!({"type":"session.create","title":label(title,240)?,"agentIds":members(ids)?}))
}

pub(super) fn switch(name: &str, id: &str) -> Result<Value> {
    uuid(id)?;
    let (kind, on) = match name {
        "pin" => ("session.pin", true),
        "unpin" => ("session.pin", false),
        "archive" => ("session.archive", true),
        "restore" => ("session.archive", false),
        "pause" => ("session.pause", true),
        "resume" => ("session.pause", false),
        "cancel" => return Ok(json!({"type":"turn.cancel","id":id})),
        _ => return Err(INVALID),
    };
    Ok(json!({"type":kind,"id":id,"value":on}))
}

pub(super) fn build(cmd: &str, args: &[String], role: &str) -> Result<Value> {
    if !matches!(role, "admin" | "member") {
        return Err(READ_ONLY);
    }
    if cmd.starts_with("agent-") && role != "admin" {
        return Err("Only administrators can manage agents.");
    }
    match (cmd, args) {
        ("new", [ids, title]) => new_session(ids, title),
        ("send", [id, who]) => {
            uuid(id)?;
            if !agent(who) {
                return Err(INVALID);
            }
            message(id, who, &read(32000)?)
        }
        ("dispatch", [id, ids, tail @ ..]) if tail.len() <= 1 => {
            queue::dispatch(id, ids, tail.first().map(String::as_str))
        }
        ("order", [id, previous, next]) => queue::order(id, previous, next),
        ("revise", [id]) => queue::revise(id),
        ("rename", [id, title]) => {
            uuid(id)?;
            Ok(json!({"type":"session.rename","id":id,"title":label(title,240)?}))
        }
        ("members", [id, old, new]) => {
            uuid(id)?;
            Ok(
                json!({"type":"session.members","id":id,"previous":members(old)?,"agentIds":members(new)?}),
            )
        }
        ("reset", [id, flag]) if flag == "--forget-context" => {
            uuid(id)?;
            Ok(json!({"type":"session.reset","id":id}))
        }
        ("clear", [id, count]) => {
            uuid(id)?;
            let turns = count.parse::<i32>().map_err(|_| INVALID)?;
            if turns < 0 || turns.to_string() != *count {
                return Err(INVALID);
            }
            Ok(json!({"type":"session.clear","id":id,"turnCount":turns}))
        }
        ("agent-new", [engine, name]) if matches!(engine.as_str(), "codex" | "claude") => Ok(
            json!({"type":"agent.create","engine":engine,"name":label(name,64)?,"role":read(2048)?}),
        ),
        ("agent-edit", [id, name]) => {
            uuid(id)?;
            Ok(json!({"type":"agent.edit","id":id,"name":label(name,64)?,"role":read(2048)?}))
        }
        ("agent-remove", [id, flag]) if flag == "--confirm-remove" => {
            uuid(id)?;
            Ok(json!({"type":"agent.remove","id":id}))
        }
        (cmd, [id]) => switch(cmd, id),
        _ => Err(INVALID),
    }
}

pub(super) fn interactive(line: &str, session: &str, who: &str) -> Result<Value> {
    if let Some(text) = line.strip_prefix("/send ") {
        return message(session, who, text);
    }
    if let Some(turn) = line.strip_prefix("/cancel ") {
        return switch("cancel", turn);
    }
    match line {
        "/pause" => switch("pause", session),
        "/resume" => switch("resume", session),
        _ => Err(INVALID),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn attachment_executes_only_explicit_commands() {
        let id = Uuid::new_v4().to_string();
        assert!(interactive("/send Hi", &id, "steward").is_ok());
        assert!(interactive("/pause", &id, "steward").is_ok());
        assert!(interactive("/resume", &id, "steward").is_ok());
        assert!(interactive(&format!("/cancel {id}"), &id, "steward").is_ok());
        for input in [
            "approve",
            "/approve",
            "/always",
            "/send",
            "/cancel",
            "/cancel other",
            "/cancel ../",
            "/resume extra",
            "/reset",
            "hello",
        ] {
            assert!(interactive(input, &id, "steward").is_err());
        }
    }
}
