use super::{new_id, uuid, valid, valid_members};
use crate::{
    config::User,
    error::{Error, Result, check, conflict_if},
};
use rusqlite::{Connection, params};

pub(super) struct Submission {
    pub id: String,
    pub text: String,
    pub images: Option<Vec<String>>,
    pub effort: Option<String>,
    pub agents: Vec<String>,
}

impl Submission {
    pub fn single(id: String, text: String, recipient: Option<String>) -> Self {
        Self {
            id,
            text,
            images: None,
            effort: None,
            agents: vec![recipient.unwrap_or_default()],
        }
    }

    pub fn queue(
        mut self,
        db: &Connection,
        p: &str,
        user: &User,
        now: i64,
        admission: crate::desktop::Admission,
    ) -> Result<String> {
        check(uuid(&self.id) && valid(&self.text, 32000))?;
        check(matches!(
            self.effort.as_deref(),
            None | Some("low" | "medium" | "high")
        ))?;
        let (archived, seq): (bool, i64) = db.query_row(
            "SELECT archived,count+1 FROM sessions WHERE project=?1 AND id=?2",
            params![p, self.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        conflict_if(archived)?;
        let members = db
            .prepare_cached(
                "SELECT agent FROM members WHERE project=?1 AND session=?2 ORDER BY position",
            )?
            .query_map(params![p, self.id], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if self.agents.len() == 1 && self.agents[0].is_empty() {
            self.agents[0] = members.first().ok_or(Error::Conflict)?.clone();
        }
        check(valid_members(&self.agents))?;
        conflict_if(self.agents.iter().any(|id| !members.contains(id)))?;
        let generation = admission.admit(
            db,
            p,
            &self.id,
            &self.agents,
            now,
            (self.effort.is_some(), self.images.is_some()),
        )?;
        let count: i64 = db.query_row(
            "SELECT COUNT(*) FROM turns WHERE project=?1 AND session=?2 AND status='queued'",
            params![p, self.id],
            |r| r.get(0),
        )?;
        let total = self.agents.len() as i64;
        if count + total > 20 {
            return Err(Error::Full);
        }
        if let Some(ref images) = self.images {
            super::images::validate(images)?;
        }
        let images = self.images.unwrap_or_default();
        let batch = new_id();
        let mut insert = db.prepare_cached(
            "INSERT INTO turns(project,session,id,seq,agent,author,text,status,created,updated)
             VALUES (?1,?2,?3,?4,?5,?6,?7,'queued',?8,?8)",
        )?;
        let mut meta = db.prepare_cached(
            "INSERT INTO turn_meta(project,turn,actor,batch,position,total,effort,image_count)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        )?;
        for (index, chosen) in self.agents.iter().enumerate() {
            let turn = if index == 0 { batch.clone() } else { new_id() };
            insert.execute(params![
                p,
                self.id,
                turn,
                seq + index as i64,
                chosen,
                user.name,
                self.text,
                now
            ])?;
            meta.execute(params![
                p,
                turn,
                user.id,
                batch,
                index as i64 + 1,
                total,
                self.effort.as_deref().unwrap_or_default(),
                images.len() as i64
            ])?;
            if let Some(generation) = generation {
                db.execute(
                    "INSERT INTO temp.vo_desktop_turns(project,turn,generation) VALUES (?1,?2,?3)",
                    params![p, turn, generation],
                )?;
            }
        }
        if !images.is_empty() {
            let data = serde_json::to_string(&images).map_err(|_| Error::Unavailable)?;
            db.execute(
                "INSERT INTO turn_images(project,batch,payload) VALUES (?1,?2,?3)",
                params![p, batch, data],
            )?;
        }
        db.execute(
            "UPDATE sessions SET count=count+?3,updated=?4 WHERE project=?1 AND id=?2",
            params![p, self.id, total, now],
        )?;
        Ok(batch)
    }
}

pub(super) fn revise(
    db: &Connection,
    p: &str,
    user: &User,
    id: &str,
    previous: &str,
    text: &str,
    now: i64,
) -> Result<()> {
    check(uuid(id) && valid(previous, 32000) && valid(text, 32000))?;
    let (sid, owned, allowed):(String,bool,bool)=db.query_row(
        "SELECT t.session,coalesce(m.actor=?3,0),coalesce(t.status='queued' AND t.text=?4 AND m.total=1,0)
         FROM turns t LEFT JOIN turn_meta m ON m.project=t.project AND m.turn=t.id
         WHERE t.project=?1 AND t.id=?2",
         params![p,id,user.id,previous],
         |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
    if !owned {
        return Err(Error::Forbidden);
    }
    conflict_if(!allowed)?;
    db.execute(
        "UPDATE turns SET text=?3,updated=?4 WHERE project=?1 AND id=?2",
        params![p, id, text, now],
    )?;
    super::touch(db, p, &sid, now)
}

pub(super) fn order(
    db: &Connection,
    p: &str,
    sid: &str,
    previous: &[String],
    ids: &[String],
    now: i64,
) -> Result<()> {
    fn unique(ids: &[String]) -> bool {
        (1..=20).contains(&ids.len())
            && ids
                .iter()
                .enumerate()
                .all(|(i, id)| uuid(id) && !ids[..i].contains(id))
    }
    check(
        uuid(sid)
            && unique(previous)
            && unique(ids)
            && ids.len() == previous.len()
            && ids.iter().all(|id| previous.contains(id)),
    )?;
    let archived: bool = db.query_row(
        "SELECT archived FROM sessions WHERE project=?1 AND id=?2",
        params![p, sid],
        |r| r.get(0),
    )?;
    conflict_if(archived)?;
    let current = db
        .prepare_cached(
            "SELECT t.id FROM turns t LEFT JOIN turn_order o ON o.project=t.project AND o.turn=t.id
         WHERE t.project=?1 AND t.session=?2 AND t.status='queued'
         ORDER BY coalesce(o.place,t.seq) LIMIT 21",
        )?
        .query_map(params![p, sid], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    conflict_if(current != previous)?;
    if previous == ids {
        return Ok(());
    }
    // All outstanding turns receive dense ranks. New seq values always exceed them.
    let mut save = db.prepare_cached(
        "INSERT INTO turn_order(project,turn,place)
        VALUES(?1,?2,?3) ON CONFLICT(project,turn) DO UPDATE SET place=excluded.place",
    )?;
    for (i, id) in ids.iter().enumerate() {
        save.execute(params![p, id, i as i64 + 1])?;
    }
    super::touch(db, p, sid, now)
}
