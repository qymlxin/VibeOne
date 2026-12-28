//! Explicit, read-only access to verified documents in a personal Host.
//! Neither this module nor the Host sends the contents as a prompt.
use super::*;

const CORRUPT: &str = "Invalid private document response.";

#[derive(Deserialize)]
struct Page<T> {
    items: Vec<T>,
    more: bool,
}

impl<T> Page<T> {
    fn next(&self, skip: u32, size: usize) -> Result<Option<u32>> {
        if self.items.len() > size || self.more && self.items.len() != size {
            return Err(CORRUPT);
        }
        Ok(self.more.then_some(skip + size as u32))
    }
}

#[derive(Deserialize)]
struct Document {
    id: String,
    kind: String,
    title: String,
    count: u32,
    updated: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    seq: u32,
    kind: String,
    sender: String,
    sender_index: u32,
    timestamp: u64,
    bytes: usize,
    text: String,
}

impl Entry {
    fn validate(&self, seq: u32) -> bool {
        self.seq == seq
            && self.seq <= 5000
            && (1..=9007199254740991).contains(&self.timestamp)
            && !self.sender.is_empty()
            && self.sender.len() <= 256
            && match self.kind.as_str() {
                "attachment" => {
                    self.sender_index == 0 && self.text.is_empty() && self.bytes <= 4 << 20
                }
                "user" | "agent" | "artifact" => {
                    self.text.len() == self.bytes
                        && (1..=131072).contains(&self.bytes)
                        && self.sender_index <= 5000
                        && (self.sender_index == 0) == (self.kind == "artifact")
                }
                _ => false,
            }
    }

    fn show(&self) {
        let mut name = clean(&self.sender);
        if self.sender_index > 0 {
            name.push_str(&format!(" ({})", self.sender_index));
        }
        println!(
            "#{} [{}] {}  {} bytes  at={}",
            self.seq, self.kind, name, self.bytes, self.timestamp
        );
        if !self.text.is_empty() {
            println!("  {}", view::body(&self.text));
        }
    }
}

fn offset(args: &[String]) -> Result<u32> {
    match args {
        [] => Ok(0),
        [raw] => {
            let n = raw.parse::<u32>().map_err(|_| INVALID)?;
            if n > 1_000_000 || n.to_string() != *raw {
                return Err(INVALID);
            }
            Ok(n)
        }
        _ => Err(INVALID),
    }
}

pub(super) async fn read(
    client: &Client,
    kind: &str,
    role: &str,
    cmd: &str,
    args: &[String],
) -> Result<()> {
    if !client.host.local() || kind != "local" || role != "admin" {
        return Err("Private documents require their personal Host owner.");
    }
    let base = format!("{}/resources", client.base);
    let next = match (cmd, args) {
        ("library", tail) => {
            let skip = offset(tail)?;
            let page: Page<Document> = client.host.get(&format!("{base}/library/{skip}")).await?;
            let next = page.next(skip, 32)?;
            if page.items.iter().any(|doc| {
                uuid(&doc.id).is_err()
                    || !matches!(doc.kind.as_str(), "group" | "conversation")
                    || !(1..=5000).contains(&doc.count)
                    || doc.title.len() > 240
            }) {
                return Err(CORRUPT);
            }
            if page.items.is_empty() {
                println!("No private documents on this page.");
            }
            for doc in page.items {
                println!(
                    "{}  [{}]  count={}  updated={}  {}",
                    doc.id,
                    doc.kind,
                    doc.count,
                    doc.updated,
                    clean(&doc.title)
                );
            }
            next
        }
        ("document", [id, tail @ ..]) => {
            uuid(id)?;
            let skip = offset(tail)?;
            let page: Page<Entry> = client
                .host
                .get(&format!("{base}/archive/{id}.{skip}"))
                .await?;
            let next = page.next(skip, 12)?;
            if !page
                .items
                .iter()
                .enumerate()
                .all(|(i, entry)| entry.validate(skip + i as u32 + 1))
            {
                return Err(CORRUPT);
            }
            println!(
                "Private desktop archive. Sender identities are unverified. Attachments are labels only."
            );
            for entry in page.items {
                entry.show();
            }
            next
        }
        _ => return Err(INVALID),
    };
    if let Some(next) = next {
        println!("Next offset {next}");
    }
    Ok(())
}
