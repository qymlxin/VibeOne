//! The SDK keeps original arguments. This module handles bounded projections
//! while the containing Host transaction owns the lease and user identity.
use super::{uuid, valid};
use crate::error::{Error, Result, check, conflict_if};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Choice {
    label: String,
    description: String,
}
#[derive(Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Question {
    question: String,
    multi_select: bool,
    options: Vec<Choice>,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(tag = "tool", deny_unknown_fields)]
pub enum Prompt {
    Edit {
        id: String,
        path: String,
        bytes: u32,
        removed: u32,
        all: bool,
    },
    Write {
        id: String,
        path: String,
        bytes: u32,
        removed: u32,
        all: bool,
    },
    AskUserQuestion {
        id: String,
        questions: Vec<Question>,
    },
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    #[serde(skip_serializing_if = "Option::is_none")]
    choices: Option<Vec<u8>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
}
fn clean(s: &str) -> bool {
    !s.chars()
        .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
}
fn safe_path(s: &str) -> bool {
    valid(s, 512)
        && clean(s)
        && !s.contains(['\\', ':'])
        && s.split('/').all(|part| {
            let lower = part.to_ascii_lowercase();
            !part.is_empty()
                && part.trim() == part
                && !part.starts_with('.')
                && !matches!(
                    lower.as_str(),
                    "credentials" | "credentials.json" | "id_rsa" | "id_ed25519"
                )
                && ![".pem", ".key", ".p12", ".pfx", ".jks"]
                    .iter()
                    .any(|ext| lower.ends_with(ext))
        })
}
impl Prompt {
    fn detail(&self) -> Result<(&str, &str)> {
        let (id, tool) = match self {
            Self::Edit {
                id,
                path,
                bytes,
                removed,
                ..
            } => {
                check(safe_path(path) && *bytes <= 1 << 20 && *removed <= 1 << 20)?;
                (id, "Edit")
            }
            Self::Write {
                id,
                path,
                bytes,
                removed,
                all,
            } => {
                check(safe_path(path) && *bytes <= 1 << 20 && *removed == 0 && !all)?;
                (id, "Write")
            }
            Self::AskUserQuestion { id, questions } => {
                check((1..=4).contains(&questions.len()))?;
                for (i, q) in questions.iter().enumerate() {
                    check(
                        valid(&q.question, 1024)
                            && clean(&q.question)
                            && !questions[..i].iter().any(|x| x.question == q.question)
                            && (2..=4).contains(&q.options.len()),
                    )?;
                    for (j, o) in q.options.iter().enumerate() {
                        check(
                            valid(&o.label, 160)
                                && clean(&o.label)
                                && o.description.len() <= 512
                                && clean(&o.description)
                                && !q.options[..j].iter().any(|x| x.label == o.label),
                        )?;
                    }
                }
                (id, "AskUserQuestion")
            }
        };
        check(uuid(id))?;
        Ok((id, tool))
    }
    fn response(&self, allow: bool, answers: Option<Vec<Answer>>) -> Result<Value> {
        let (id, _) = self.detail()?;
        let mut body = json!({"id":id,"allow":allow});
        match (self, allow, answers) {
            (Self::AskUserQuestion { questions, .. }, true, Some(values)) => {
                check(questions.len() == values.len())?;
                for (q, value) in questions.iter().zip(&values) {
                    let good = match (&value.choices, &value.text) {
                        (Some(indexes), None) => {
                            !indexes.is_empty()
                                && (indexes.len() == 1 || q.multi_select)
                                && indexes.iter().enumerate().all(|(i, n)| {
                                    usize::from(*n) < q.options.len() && !indexes[..i].contains(n)
                                })
                        }
                        (None, Some(text)) => valid(text, 1024) && clean(text),
                        _ => false,
                    };
                    check(good)?;
                }
                body["answers"] = json!(values);
            }
            (Self::AskUserQuestion { .. }, true, None) | (_, _, Some(_)) => {
                return Err(Error::Invalid);
            }
            _ => {}
        }
        Ok(body)
    }
}

pub fn retire(db: &Connection, p: &str, turn: &str, now: i64) -> Result<()> {
    db.execute(
        "UPDATE tool_requests SET state='cancelled',updated=?3,prompt=NULL,response=NULL
        WHERE project=?1 AND turn=?2 AND prompt IS NOT NULL",
        params![p, turn, now],
    )?;
    Ok(())
}

// Called only after matching a running lease and instance. A command
// receipt can be replayed but a tool grant can be consumed just once.
pub fn observe(
    db: &Connection,
    p: &str,
    turn: &str,
    prompt: Prompt,
    now: i64,
) -> Result<Option<Value>> {
    let (id, tool) = prompt.detail()?;
    let text = serde_json::to_string(&prompt).map_err(|_| Error::Invalid)?;
    let prior = db
        .query_row(
            "SELECT turn,prompt,response FROM tool_requests WHERE project=?1 AND id=?2",
            params![p, id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .optional()?;
    if let Some((original, stored, response)) = prior {
        conflict_if(original != turn)?;
        let Some(stored) = stored else {
            return Ok(Some(json!({"id":id,"allow":false})));
        };
        conflict_if(stored != text)?;
        let Some(response) = response else {
            return Ok(None);
        };
        let value = serde_json::from_str(&response).map_err(|_| Error::Unavailable)?;
        db.execute(
            "UPDATE tool_requests SET prompt=NULL,response=NULL WHERE project=?1 AND id=?2",
            params![p, id],
        )?;
        return Ok(Some(value));
    }
    let count: i64 = db.query_row(
        "SELECT COUNT(*) FROM tool_requests WHERE project=?1 AND turn=?2",
        params![p, turn],
        |r| r.get(0),
    )?;
    conflict_if(count >= 64)?;
    let inserted = db.execute(
        "INSERT INTO tool_requests(project,id,turn,session,actor,tool,expires,updated,state,prompt)
        SELECT t.project,?3,t.id,t.session,m.actor,?4,?5,?6,'pending',?7
        FROM turns t JOIN agents a ON a.project=t.project AND a.id=t.agent
        JOIN turn_meta m ON m.project=t.project AND m.turn=t.id
        WHERE t.project=?1 AND t.id=?2 AND t.status='running' AND a.engine='claude'",
        params![p, turn, id, tool, now + 180_000, now, text],
    )?;
    conflict_if(inserted != 1)?;
    Ok(None)
}

pub struct Reply {
    pub turn: String,
    pub request_id: String,
    pub allow: bool,
    pub answers: Option<Vec<Answer>>,
}
impl Reply {
    pub fn commit(self, db: &Connection, p: &str, actor: &str, now: i64) -> Result<String> {
        check(uuid(&self.turn) && uuid(&self.request_id))?;
        let record=db.query_row(
          "SELECT r.actor,r.prompt FROM tool_requests r JOIN turns t ON t.project=r.project AND t.id=r.turn
           WHERE r.project=?1 AND r.id=?2 AND r.turn=?3 AND r.state='pending' AND r.expires>?4
           AND t.status='running' AND t.expires>?4", params![p,self.request_id,self.turn,now],
           |r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()?.ok_or(Error::Conflict)?;
        if record.0 != actor {
            return Err(Error::Forbidden);
        }
        let prompt: Prompt = serde_json::from_str(&record.1).map_err(|_| Error::Unavailable)?;
        let answer = prompt.response(self.allow, self.answers)?;
        let state = if self.allow { "allowed" } else { "denied" };
        db.execute(
            "UPDATE tool_requests SET state=?3,response=?4,updated=?5 WHERE project=?1 AND id=?2",
            params![p, self.request_id, state, answer.to_string(), now],
        )?;
        Ok(self.turn)
    }
}

pub fn inbox(db: &Connection, p: &str, actor: &str, now: i64) -> Result<Value> {
    let mut q = db.prepare_cached(
        "SELECT id,turn,session,expires,tool,state,updated,prompt FROM tool_requests
      WHERE project=?1 AND actor=?2 ORDER BY updated DESC,id LIMIT 21",
    )?;
    let mut rows = q.query(params![p, actor])?;
    let mut recent = vec![];
    let mut items = vec![];
    while let Some(r) = rows.next()? {
        let state: String = r.get(5)?;
        let turn: String = r.get(1)?;
        let session: String = r.get(2)?;
        if state == "pending" {
            let prompt: Value =
                serde_json::from_str(&r.get::<_, String>(7)?).map_err(|_| Error::Unavailable)?;
            items.push(json!({"turnId":turn,"sessionId":session,"expiresAt":r.get::<_,i64>(3)?,"request":prompt}));
        } else if recent.len() < 20 {
            recent.push(
                json!({"id":r.get::<_,String>(0)?,"turnId":turn,"sessionId":session,
                "tool":r.get::<_,String>(4)?,"state":state,"updatedAt":r.get::<_,i64>(6)?}),
            );
        }
    }
    Ok(json!({"now":now,"items":items,"recent":recent}))
}
