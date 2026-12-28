//! Bounded, read-only project search. A term is never parsed as a command,
//! included in the URL or stored as a retryable mutation.
use super::*;
use std::collections::HashSet;

const BAD_QUERY: &str = "Enter one line of 1–80 characters on stdin.";
const BAD_PAGE: &str = "Unexpected search results.";
const MAX_SAFE: u64 = 9_007_199_254_740_991;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Results {
    items: Vec<Hit>,
    scanned: usize,
    before: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Hit {
    session_id: String,
    title: String,
    seq: u64,
    updated_at: u64,
    source: String,
    snippet: String,
}

impl Results {
    fn validate(&self, query: &str, cursors: &mut HashSet<String>) -> Result<()> {
        if self.scanned > 4096 || self.items.len() > self.scanned.min(20) {
            return Err(BAD_PAGE);
        }
        if let Some(id) = &self.before
            && (self.scanned == 0 || uuid(id).is_err() || !cursors.insert(id.clone()))
        {
            return Err(BAD_PAGE);
        }
        let mut turns = HashSet::new();
        let term = query.to_ascii_lowercase();
        for hit in &self.items {
            if uuid(&hit.session_id).is_err()
                || !(1..=MAX_SAFE).contains(&hit.seq)
                || hit.updated_at > MAX_SAFE
                || hit.title.len() > 240
                || hit.title.trim().is_empty()
                || !matches!(hit.source.as_str(), "text" | "answer")
                || hit.snippet.chars().count() > 82 + term.chars().count()
                || !hit.snippet.to_ascii_lowercase().contains(&term)
                || !turns.insert((&hit.session_id, hit.seq))
            {
                return Err(BAD_PAGE);
            }
        }
        Ok(())
    }

    fn show(&self, project: &str, scanned: usize) {
        if self.items.is_empty() {
            if self.before.is_some() {
                println!("No matches in these windows. More history remains.");
            } else {
                println!("No matching messages in the remaining history.");
            }
        }
        for h in &self.items {
            println!(
                "{}  #{}  {}  {}  {}",
                h.session_id,
                h.seq,
                h.updated_at,
                h.source,
                clean(&h.title)
            );
            println!("    │ {}", clean(&h.snippet));
            println!(
                "    vibeone-chat history {project} {} {}",
                h.session_id,
                h.seq + 1
            );
        }
        println!("Scanned {scanned} turns");
        if let Some(before) = &self.before {
            println!("Continue before {before}");
        }
    }
}

fn input() -> Result<String> {
    let mut line = String::new();
    let mut reader = io::stdin().lock().take(1025);
    if io::stdin().is_terminal() {
        eprintln!("Search project messages");
        reader.read_line(&mut line).map_err(|_| BAD_QUERY)?;
    } else {
        reader.read_to_string(&mut line).map_err(|_| BAD_QUERY)?;
    }
    let term = line.trim();
    if line.len() > 1024
        || !(1..=80).contains(&term.chars().count())
        || term.chars().any(view::control)
    {
        return Err(BAD_QUERY);
    }
    Ok(term.to_owned())
}

pub(super) async fn run(client: &Client, project: &str, args: &[String]) -> Result<()> {
    let mut before = match args {
        [] => None,
        [id] => Some(uuid(id)?.to_string()),
        _ => return Err(INVALID),
    };
    let query = input()?;
    let mut seen: HashSet<_> = before.iter().cloned().collect();
    let mut scanned = 0;
    for window in 1..=8 {
        let mut request = json!({"query":query});
        if let Some(cursor) = before {
            request["before"] = Value::String(cursor);
        }
        let body = serde_json::to_vec(&request).map_err(|_| BAD_QUERY)?;
        let page: Results = client.host.lookup(&client.base, &body).await?;
        page.validate(&query, &mut seen)?;
        scanned += page.scanned;
        if !page.items.is_empty() || page.before.is_none() || window == 8 {
            page.show(project, scanned);
            break;
        }
        before = page.before;
    }
    Ok(())
}
