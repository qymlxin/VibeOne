//! Personal directory mode advertises this optional protocol explicitly.
//! Project credentials stay inside the personal Host.
use super::*;

const PATH: &str = "/v1/personal/projects";
const PERSONAL: &str = "Use the private-directory Host as its owner to manage personal projects.";

#[derive(Deserialize)]
struct Listing {
    projects: Vec<Row>,
}
#[derive(Deserialize)]
struct Row {
    id: String,
    name: String,
    archived: bool,
    revision: u64,
}

fn id(value: &str) -> Result<&str> {
    if value.len() != 33
        || !value.starts_with('P')
        || !value[1..]
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(INVALID);
    }
    Ok(value)
}
fn name(value: &str) -> Result<&str> {
    if value.trim() != value || !(1..=120).contains(&value.chars().count()) || clean(value) != value
    {
        return Err(INVALID);
    }
    Ok(value)
}
fn revision(value: &str) -> Result<u64> {
    let n = value.parse::<u64>().map_err(|_| INVALID)?;
    if n.to_string() != value || !(1..=9007199254740991).contains(&n) {
        return Err(INVALID);
    }
    Ok(n)
}

fn body(args: &[String]) -> Result<Value> {
    match args {
        [cmd, new] if cmd == "create" => Ok(json!({"action":"create","name":name(new)?})),
        [cmd, project, rev, new] if cmd == "rename" => Ok(
            json!({"action":"rename","id":id(project)?,"name":name(new)?,"revision":revision(rev)?}),
        ),
        [cmd, project, rev] if matches!(cmd.as_str(), "archive" | "restore") => {
            Ok(json!({"action":cmd,"id":id(project)?,"revision":revision(rev)?}))
        }
        _ => Err(INVALID),
    }
}

pub(super) async fn run(host: &Host, me: &Me, args: &[String], retry: Option<Uuid>) -> Result<()> {
    if !host.local()
        || me.host != "local"
        || !me.personal_projects
        || !me.user.as_ref().is_some_and(|u| u.id == "owner")
        || !me
            .projects
            .iter()
            .any(|p| p.id == "VO" && p.role == "admin")
    {
        return Err(PERSONAL);
    }
    if args == ["list"] && retry.is_none() {
        let listing: Listing = host.get(PATH).await?;
        if listing.projects.is_empty() {
            println!("No additional personal projects.");
        }
        for row in listing.projects {
            println!(
                "{}  revision={}  {}  {}",
                id(&row.id)?,
                row.revision,
                if row.archived { "archived" } else { "active" },
                clean(&row.name)
            );
        }
        return Ok(());
    }
    let request = body(args)?;
    let bytes = serde_json::to_vec(&request).map_err(|_| INVALID)?;
    let key = retry.unwrap_or_else(Uuid::new_v4);
    eprintln!("Request UUID {key}");
    let receipt: Receipt = host.request(PATH, Some((key, &bytes))).await?;
    if request.get("id").is_some_and(|prior| prior != &receipt.id) {
        return Err("Unexpected project receipt.");
    }
    println!("{}", id(&receipt.id)?);
    Ok(())
}
