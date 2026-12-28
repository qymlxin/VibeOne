use crate::{
    commands::uuid,
    config::hash,
    error::{Error, Result, check, conflict_if, decode},
    store::touch,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Poll {
    instance: String,
    engines: Vec<String>,
    inputs: Option<Vec<String>>,
}
pub fn poll(db: &Connection, p: &str, raw: &[u8], now: i64, desktop: bool) -> Result<Value> {
    let Poll {
        instance,
        engines,
        inputs,
    } = decode(raw)?;
    if let Some(types) = &inputs {
        check(
            (1..=2).contains(&types.len())
                && types.first() != types.get(1)
                && types
                    .iter()
                    .all(|s| matches!(s.as_str(), "effort" | "jpeg")),
        )?;
    }
    let supports = |name: &str| inputs.as_ref().is_some_and(|a| a.iter().any(|s| s == name));
    check(
        (1..=64).contains(&instance.len())
            && instance
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')),
    )?;
    check(
        (1..=2).contains(&engines.len())
            && engines.first() != engines.get(1)
            && engines
                .iter()
                .all(|s| matches!(s.as_str(), "codex" | "claude")),
    )?;
    if desktop {
        crate::desktop::announce(db, p, &instance, &engines)?;
    }
    let leased: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM turns WHERE project=?1 AND lease IS NOT NULL)",
        [p],
        |r| r.get(0),
    )?;
    let different: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM nodes WHERE project=?1 AND instance<>?2 AND (seen>?3 OR ?4))",
        params![p, instance, now - 45_000, leased],
        |r| r.get(0),
    )?;
    conflict_if(different)?;
    db.execute(
        "INSERT INTO nodes VALUES(?1,?2,?3,?4) ON CONFLICT(project) DO UPDATE
         SET instance=excluded.instance,engines=excluded.engines,seen=excluded.seen",
        params![p, instance, json!(engines).to_string(), now],
    )?;
    // Even a busy poll replaces the previous declaration. Older nodes omit
    // inputs, which clears both flags rather than inheriting them.
    let effort = supports("effort");
    let jpeg = supports("jpeg");
    db.execute(
        "INSERT INTO vo_node_inputs(project,instance,seen,effort,jpeg) VALUES(?1,?2,?3,?4,?5)
         ON CONFLICT(project) DO UPDATE SET instance=excluded.instance,seen=excluded.seen,
         effort=excluded.effort,jpeg=excluded.jpeg",
        params![p, instance, now, effort, jpeg],
    )?;
    if leased {
        return Ok(Value::Null);
    }
    // Select eligible heads across sessions. Never overtake an earlier turn in
    // the same session even when only its successor's engine is online.
    // Start from the small in-memory set, even if an old project has a
    // large queue. The predecessor subquery below still sees every turn.
    let source = if desktop {
        "temp.vo_desktop_turns d JOIN temp.vo_desktop_grant g USING(project,generation)
         CROSS JOIN turns t ON t.project=d.project AND t.id=d.turn"
    } else {
        "turns t"
    };
    let candidate = db.query_row(
        &format!("SELECT t.id,t.session,t.agent,a.name,a.role,a.engine,t.text,m.context,coalesce(meta.effort,''),coalesce(meta.image_count,0)
 FROM {source} JOIN sessions s ON s.project=t.project AND s.id=t.session
 JOIN members m ON m.project=t.project AND m.session=t.session AND m.agent=t.agent
 JOIN agents a ON a.project=t.project AND a.id=t.agent
 LEFT JOIN turn_meta meta ON meta.project=t.project AND meta.turn=t.id
 LEFT JOIN turn_order moved ON moved.project=t.project AND moved.turn=t.id
 WHERE t.project=?1 AND (NOT ?7 OR meta.actor='owner') AND t.status='queued' AND s.paused=0 AND s.archived=0
 AND (?5 OR coalesce(meta.effort,'')='') AND (?6 OR coalesce(meta.image_count,0)=0)
 AND a.engine IN (?2,?3) AND (m.instance IS NULL OR m.instance=?4)
 AND NOT EXISTS(SELECT 1 FROM turns q LEFT JOIN turn_order prior
     ON prior.project=q.project AND prior.turn=q.id WHERE q.project=t.project AND q.session=t.session
     AND q.status='queued' AND coalesce(prior.place,q.seq)<coalesce(moved.place,t.seq))
 ORDER BY t.ordinal LIMIT 1"),
        params![p, engines[0], engines.get(1), instance,effort,jpeg,desktop],
        |r| {
 let mut order = json!({
            "id": r.get::<_,String>(0)?,
            "sessionId": r.get::<_,String>(1)?,
            "agentId": r.get::<_,String>(2)?,
            "agentName": r.get::<_,String>(3)?,
            "role": r.get::<_,String>(4)?,
            "engine": r.get::<_,String>(5)?,
            "text": r.get::<_,String>(6)?,
        });
 if let Some(context)=r.get::<_,Option<String>>(7)?{order["context"]=Value::String(context);}
 let effort:String=r.get(8)?;
 if !effort.is_empty(){order["effort"]=Value::String(effort);}
 Ok((order,r.get::<_,i64>(9)?))
 }).optional()?;
    let Some((mut job, images)) = candidate else {
        return Ok(Value::Null);
    };
    if images > 0 {
        job["images"] =
            crate::commands::images::read(db, p, job["id"].as_str().ok_or(Error::Unavailable)?)?;
    }
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(|_| Error::Unavailable)?;
    let lease = random
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let digest = hash(lease.as_bytes());
    db.execute("UPDATE turns SET status='running',updated=?3,holder=?4,lease=?5,expires=?6 WHERE project=?1 AND id=?2",
 params![p,job["id"].as_str(),now,instance,&digest[..],now+60_000])?;
    touch(
        db,
        p,
        job["sessionId"].as_str().ok_or(Error::Unavailable)?,
        now,
    )?;
    job["lease"] = Value::String(lease);
    Ok(job)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Step {
    kind: String,
    text: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Usage {
    input: u64,
    output: u64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Report {
    id: String,
    lease: String,
    answer: Option<String>,
    steps: Option<Vec<Step>>,
    context: Option<String>,
    status: Option<String>,
    usage: Option<Usage>,
    error: Option<String>,
    request: Option<crate::commands::decisions::Prompt>,
}
impl Report {
    fn validate(&self, finish: bool) -> Result<()> {
        check(
            uuid(&self.id)
                && self.lease.len() == 64
                && self.lease.bytes().all(|b| b.is_ascii_hexdigit()),
        )?;
        if let Some(answer) = &self.answer {
            check(answer.len() <= 128 * 1024 && !answer.contains('\0'))?;
        }
        if let Some(steps) = &self.steps {
            check(
                steps.len() <= 80
                    && steps.iter().all(|s| {
                        matches!(s.kind.as_str(), "tool" | "plan" | "notice")
                            && s.text.len() <= 1024
                            && !s.text.trim().is_empty()
                            && !s.text.contains('\0')
                    }),
            )?;
        }
        if let Some(context) = &self.context {
            check(
                context.len() <= 1024
                    && !context.trim().is_empty()
                    && !context.contains(char::is_control),
            )?;
        }
        if finish {
            check(self.request.is_none())?;
            check(
                self.answer.is_some()
                    && self.steps.is_some()
                    && matches!(
                        self.status.as_deref(),
                        Some("succeeded" | "cancelled" | "failed")
                    ),
            )?;
            if let Some(v) = &self.usage {
                check(v.input.max(v.output) <= 9_007_199_254_740_991)?;
            }
            if let Some(e) = &self.error {
                check(matches!(
                    e.as_str(),
                    "sdk_error" | "context_error" | "cancelled" | "limit" | "offline"
                ))?;
            }
        } else {
            check(self.status.is_none() && self.error.is_none() && self.usage.is_none())?;
        }
        Ok(())
    }
}

pub fn report(
    db: &Connection,
    p: &str,
    raw: &[u8],
    now: i64,
    finish: bool,
    desktop: bool,
) -> Result<Value> {
    let v: Report = decode(raw)?;
    v.validate(finish)?;
    if desktop {
        crate::desktop::check_turn(db, p, &v.id)?;
    }
    let (session, agent, instance, lease, cancel): (String, String, String, Vec<u8>, bool) = db.query_row(
 "SELECT t.session,t.agent,t.holder,t.lease,t.status='cancelling' FROM turns t JOIN nodes n ON n.project=t.project AND n.instance=t.holder
 WHERE t.project=?1 AND t.id=?2 AND t.expires>?3",
        params![p, v.id, now],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
    ).optional()?.ok_or(Error::Conflict)?;
    conflict_if(lease != hash(v.lease.as_bytes()))?;
    if let Some(handle) = &v.context {
        let count=db.execute("UPDATE members SET context=?4,instance=?5 WHERE project=?1 AND session=?2 AND agent=?3 AND
 (context IS NULL OR (context=?4 AND instance=?5))",params![p,session,agent,handle,instance])?;
        conflict_if(count != 1)?;
    }
    // Carry forward only options from this same validated registration.
    db.execute(
        "UPDATE vo_node_inputs SET seen=?2 WHERE project=?1 AND instance=?3
         AND seen=(SELECT seen FROM nodes WHERE project=?1)",
        params![p, now, instance],
    )?;
    db.execute("UPDATE nodes SET seen=?2 WHERE project=?1", params![p, now])?;
    touch(db, p, &session, now)?;
    let steps = v.steps.map(|s| json!(s).to_string());
    if !finish {
        db.execute("UPDATE turns SET answer=coalesce(?3,answer),steps=coalesce(?4,steps),expires=?5,updated=?6
 WHERE project=?1 AND id=?2",params![p,v.id,v.answer,steps,now+60_000,now])?;
        let mut result = json!({"cancel":cancel});
        if !cancel && let Some(prompt) = v.request {
            if let Some(answer) = crate::commands::decisions::observe(db, p, &v.id, prompt, now)? {
                result["decision"] = answer;
            }
        } else {
            crate::commands::decisions::retire(db, p, &v.id, now)?;
        }
        return Ok(result);
    }
    crate::commands::decisions::retire(db, p, &v.id, now)?;
    let status = if cancel {
        "cancelled"
    } else {
        v.status.as_deref().ok_or(Error::Invalid)?
    };
    let error = match status {
        "cancelled" => Some("cancelled"),
        "failed" => Some(v.error.as_deref().unwrap_or("sdk_error")),
        _ => None,
    };
    let usage = v.usage.map(|u| json!(u).to_string());
    db.execute("UPDATE turns SET status=?3,answer=?4,steps=?5,updated=?6,usage=?7,error=?8,lease=NULL,expires=NULL,holder=NULL
 WHERE project=?1 AND id=?2",params![p,v.id,status,v.answer,steps,now,usage,error])?;
    if status != "succeeded" {
        db.execute(
            "UPDATE sessions SET paused=1 WHERE project=?1 AND id=?2",
            params![p, session],
        )?;
    }
    Ok(json!({"status":status}))
}
