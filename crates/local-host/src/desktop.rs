//! Dedicated desktop mode. The writer is the single authority for the current
//! activation and its admitted turns. Never infer consent from timestamps.
use crate::{
    Host,
    error::{Error, Result},
};
use rusqlite::{Connection, OptionalExtension, params};

#[cfg(unix)]
pub mod control;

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

// Check before buffering any worker input and again inside the write
// transaction. A capability cannot cross a project or activation boundary.
pub fn worker(db: &Connection, project: &str, digest: &[u8; 32]) -> Result<()> {
    let allowed: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM temp.vo_desktop_grant g
           WHERE g.project=?1 AND g.credential=?2
           AND (g.project='VO' OR EXISTS(SELECT 1 FROM vo_personal_projects
              WHERE id=g.project AND owner='owner' AND archived=0)))",
        params![project, digest],
        |r| r.get(0),
    )?;
    if allowed {
        Ok(())
    } else {
        Err(Error::Unauthorized)
    }
}

pub fn announce(db: &Connection, project: &str, instance: &str, engines: &[String]) -> Result<()> {
    let engines = serde_json::to_string(engines).map_err(|_| Error::Unavailable)?;
    if instance != INSTANCE
        || db.execute(
            "UPDATE temp.vo_desktop_grant SET announced=1 WHERE project=?1 AND engines=?2",
            params![project, engines],
        )? != 1
    {
        return Err(Error::Forbidden);
    }
    Ok(())
}

// Lease and deadline checks still apply in node::report. This additional
// check matters when a worker is replaced with the same fixed instance name.
pub fn check_turn(db: &Connection, project: &str, id: &str) -> Result<()> {
    let belongs: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM temp.vo_desktop_turns d
           JOIN temp.vo_desktop_grant g USING(project,generation)
           JOIN turns t ON t.project=d.project AND t.id=d.turn
           JOIN turn_meta m ON m.project=t.project AND m.turn=t.id
           JOIN agents a ON a.project=t.project AND a.id=t.agent
           JOIN nodes n ON n.project=t.project AND n.instance=t.holder
           WHERE t.project=?1 AND t.id=?2 AND t.holder=?3 AND g.announced=1
             AND m.actor='owner' AND n.engines=g.engines
             AND a.engine IN (SELECT value FROM json_each(g.engines)))",
        params![project, id, INSTANCE],
        |r| r.get(0),
    )?;
    if belongs {
        Ok(())
    } else {
        Err(Error::Conflict)
    }
}

// Only interrupt a lease belonging to this activation. Expire through the
// existing path so waiting decisions and the affected session are retired.
pub fn revoke(db: &Connection, project: Option<&str>, now: i64) -> Result<()> {
    let current: Option<(String, bool)> = db
        .query_row(
            "SELECT project,announced FROM temp.vo_desktop_grant
         WHERE ?1 IS NULL OR project=?1",
            [project],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((id, announced)) = current else {
        return Ok(());
    };
    if announced {
        let n = db.execute(
            "UPDATE turns SET expires=?3 WHERE project=?1 AND holder=?2 AND lease IS NOT NULL
             AND id IN (SELECT turn FROM temp.vo_desktop_turns WHERE project=?1)",
            params![id, INSTANCE, now],
        )?;
        if n > 0 {
            crate::store::expire(db, now)?;
        }
        db.execute(
            "DELETE FROM nodes WHERE project=?1 AND instance=?2",
            params![id, INSTANCE],
        )?;
    }
    db.execute("DELETE FROM temp.vo_desktop_grant WHERE project=?1", [id])?;
    Ok(())
}
