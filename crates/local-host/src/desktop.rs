//! Dedicated desktop mode. The writer is the single authority for the current
//! activation and its admitted turns. Never infer consent from timestamps.
use crate::{
    Host,
    error::{Error, Result},
};
use rusqlite::{Connection, OptionalExtension, params};

pub const INSTANCE: &str = "personal-desktop";

impl Host {
    pub fn runner_visible(&self, db: &Connection, project: &str) -> Result<bool> {
        if !self.policy.desktop {
            return Ok(self.policy.has_runner(project) || self.policy.managed(project));
        }
        Ok(db.query_row(
            "SELECT EXISTS(
               SELECT 1 FROM temp.vo_desktop_grant g JOIN nodes n USING(project,engines)
               WHERE g.project=?1 AND g.announced=1 AND n.instance=?2
             )",
            params![project, INSTANCE],
            |r| r.get(0),
        )?)
    }
}

// A request can wait on its body across disable and re-enable. Only admit a
// fresh submission if the activation from before buffering is still current.
// Existing receipts are resolved before this check, including after restart.
pub enum Admission {
    Ordinary,
    Desktop(Option<String>),
}

impl Admission {
    pub fn capture(host: &Host, project: &str) -> Result<Self> {
        if !host.policy.desktop {
            return Ok(Self::Ordinary);
        }
        let db = host.db.lock().map_err(|_| Error::Unavailable)?;
        Ok(Self::Desktop(
            db.query_row(
                "SELECT generation FROM temp.vo_desktop_grant WHERE project=?1 AND announced=1",
                [project],
                |r| r.get(0),
            )
            .optional()?,
        ))
    }

    pub fn admit(
        &self,
        db: &Connection,
        project: &str,
        session: &str,
        targets: &[String],
        now: i64,
        inputs: (bool, bool),
    ) -> Result<Option<&str>> {
        let Self::Desktop(generation) = self else {
            return Ok(None);
        };
        let generation = generation.as_deref().ok_or(Error::WorkerRequired)?;
        let targets = serde_json::to_string(targets).map_err(|_| Error::Unavailable)?;
        let accepted: bool = db.query_row(
            "SELECT EXISTS (
               SELECT 1 FROM temp.vo_desktop_grant g
               JOIN nodes n USING(project,engines)
               JOIN vo_node_inputs i USING(project,instance,seen)
               WHERE g.project=?1 AND g.generation=?2 AND g.announced=1
                 AND n.instance=?3 AND n.seen>?4 AND i.effort>=?5 AND i.jpeg>=?6
                 AND (SELECT count(*) FROM members m
                      JOIN agents a ON a.project=m.project AND a.id=m.agent
                      WHERE m.project=g.project AND m.session=?7
                        AND (m.instance IS NULL OR m.instance=n.instance)
                        AND m.agent IN (SELECT value FROM json_each(?8))
                        AND a.engine IN (SELECT value FROM json_each(g.engines))
                 )=json_array_length(?8)
             )",
            params![
                project,
                generation,
                INSTANCE,
                now - 45_000,
                inputs.0,
                inputs.1,
                session,
                targets
            ],
            |r| r.get(0),
        )?;
        if !accepted {
            return Err(Error::WorkerRequired);
        }
        Ok(Some(generation))
    }
}
