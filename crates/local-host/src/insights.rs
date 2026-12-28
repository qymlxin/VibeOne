//! Project counters only. Do not project authors, handles or message content.
use crate::error::{Error, Result};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

const DAY_MS: i64 = 86_400_000;

#[derive(Default, Clone, Copy)]
struct Metrics {
    queued: u64,
    running: u64,
    cancelling: u64,
    cancelled: u64,
    failed: u64,
    interrupted: u64,
    succeeded: u64,
    context_errors: u64,
    reported: u64,
    input: u128,
    output: u128,
}

impl Metrics {
    fn add(&mut self, status: &str, context_error: bool, usage: Option<(u64, u64)>) -> Result<()> {
        match status {
            "queued" => self.queued += 1,
            "running" => self.running += 1,
            "cancelling" => self.cancelling += 1,
            "cancelled" => self.cancelled += 1,
            "failed" => self.failed += 1,
            "interrupted" => self.interrupted += 1,
            "succeeded" => self.succeeded += 1,
            _ => return Err(Error::Unavailable),
        }
        self.context_errors += u64::from(context_error);
        if let Some((input, output)) = usage {
            self.reported += 1;
            // Each report is bounded to 53 bits. Even a full table of
            // signed 64-bit row IDs cannot overflow these accumulators.
            self.input += u128::from(input);
            self.output += u128::from(output);
        }
        Ok(())
    }

    fn value(&self) -> Value {
        json!({
            "turns":self.queued+self.running+self.cancelling+self.cancelled+self.failed+self.interrupted+self.succeeded,
            "queued":self.queued,"running":self.running,"cancelling":self.cancelling,
            "cancelled":self.cancelled,"failed":self.failed,"interrupted":self.interrupted,
            "succeeded":self.succeeded,"contextErrors":self.context_errors,"reported":self.reported,
            "input":self.input.to_string(),"output":self.output.to_string()
        })
    }
}

fn engines(db: &Connection, p: &str, configured: bool, now: i64) -> Result<Vec<&'static str>> {
    if !configured {
        return Ok(Vec::new());
    }
    let live = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM json_each(engines) WHERE value='codex'),
         EXISTS(SELECT 1 FROM json_each(engines) WHERE value='claude')
         FROM nodes WHERE project=?1 AND seen>?2",
            params![p, now - 45_000],
            |row| Ok((row.get::<_, bool>(0)?, row.get::<_, bool>(1)?)),
        )
        .optional()?
        .unwrap_or_default();
    let mut result = Vec::new();
    if live.0 {
        result.push("codex")
    }
    if live.1 {
        result.push("claude")
    }
    Ok(result)
}

pub fn read(
    db: &Connection,
    p: &str,
    members: usize,
    configured: bool,
    now: i64,
    stop: &dyn Fn() -> bool,
) -> Result<Value> {
    let schema: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let (agents,sessions,archived):(i64,i64,i64)=db.query_row(
        "SELECT (SELECT count(*) FROM agents WHERE project=?1),count(*),count(*) FILTER (WHERE archived)
         FROM sessions WHERE project=?1",[p],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))
    )?;
    let live = engines(db, p, configured, now)?;
    let today = now / DAY_MS;
    let mut total = Metrics::default();
    let mut last7 = Metrics::default();
    let mut last30 = Metrics::default();
    let mut by_engine = [Metrics::default(); 2];
    let mut days = [Metrics::default(); 30];
    // Only operational metadata leaves SQLite. A streaming scan bounds
    // memory and lets abandoned requests release the shared reader promptly.
    let mut q = db.prepare_cached(
        "SELECT t.created/?2,a.engine='claude',t.status,t.error IS 'context_error',
         json_extract(t.usage,'$.input'),json_extract(t.usage,'$.output')
         FROM turns t JOIN agents a ON a.project=t.project AND a.id=t.agent WHERE t.project=?1",
    )?;
    let mut rows = q.query(params![p, DAY_MS])?;
    while let Some(row) = rows.next()? {
        if stop() {
            return Err(Error::Unavailable);
        }
        let age = today - row.get::<_, i64>(0)?;
        let engine = usize::from(row.get::<_, bool>(1)?);
        let status = row.get_ref(2)?.as_str().map_err(|_| Error::Unavailable)?;
        let context_error = row.get::<_, bool>(3)?;
        let counter = |index: usize| -> Result<Option<u64>> {
            row.get::<_, Option<i64>>(index)?
                .map(|v| u64::try_from(v).map_err(|_| Error::Unavailable))
                .transpose()
        };
        let usage = counter(4)?.zip(counter(5)?);
        total.add(status, context_error, usage)?;
        by_engine[engine].add(status, context_error, usage)?;
        if (0..30).contains(&age) {
            days[29 - age as usize].add(status, context_error, usage)?;
            last30.add(status, context_error, usage)?;
            if age < 7 {
                last7.add(status, context_error, usage)?
            }
        }
    }
    let mut date = db.prepare_cached("SELECT date(?1*86400,'unixepoch')")?;
    let mut trend = Vec::with_capacity(30);
    for (i, metrics) in days.iter().enumerate() {
        let mut day = metrics.value();
        day["date"] = Value::String(date.query_row([today - 29 + i as i64], |row| row.get(0))?);
        trend.push(day);
    }
    Ok(json!({
        "schemaVersion":schema,"members":members,"agents":agents,"sessions":sessions,"archived":archived,
        "node":{"online":!live.is_empty(),"engines":live},"total":total.value(),
        "last7":last7.value(),"last30":last30.value(),"days":trend,
        "engines":{"codex":by_engine[0].value(),"claude":by_engine[1].value()}
    }))
}
