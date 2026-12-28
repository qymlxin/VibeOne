use super::*;
use rusqlite::params;

async fn review(h: &Arc<Host>, id: &str) -> Value {
    let current = detail(h, id).await;
    let s = &current["session"];
    json!({"type":"session.delete","id":id,"title":s["title"],"updatedAt":s["updatedAt"],"turnCount":s["turnCount"]})
}

async fn archive(h: &Arc<Host>, id: &str, value: bool) {
    cmd(h, json!({"type":"session.archive","id":id,"value":value})).await;
}

#[tokio::test]
async fn deleting_requires_same_origin_admin_and_the_exact_archive_snapshot() {
    let (_dir, h) = fresh();
    let id = cmd(
        &h,
        json!({"type":"session.create","agentIds":["steward"],"title":"A  复核 / v1"}),
    )
    .await;
    post(&h, COMMAND, "ADMIN", review(&h, &id).await, 409).await;
    archive(&h, &id, true).await;
    let before = review(&h, &id).await;
    for token in ["MEMBER", "VIEWER"] {
        post(&h, COMMAND, token, before.clone(), 403).await;
    }
    post(&h, COMMAND, "NODE", before.clone(), 401).await;
    let mut no_origin = request(COMMAND, "ADMIN", &before.to_string(), &key());
    no_origin.headers_mut().remove("origin");
    response(&h, no_origin, 403).await;
    let mut device = request(COMMAND, "", &before.to_string(), &key());
    device
        .headers_mut()
        .insert("authorization", "Device test".parse().unwrap());
    response(&h, device, 401).await;
    response(
        &h,
        request(
            "/v1/projects/X/commands",
            "ADMIN",
            &before.to_string(),
            &key(),
        ),
        404,
    )
    .await;
    for k in ["title", "updatedAt", "turnCount", "id"] {
        let mut incomplete = before.clone();
        incomplete.as_object_mut().unwrap().remove(k);
        post(&h, COMMAND, "ADMIN", incomplete, 400).await;
    }
    for (k, v, status) in [
        ("title", json!("A 复核 / v1"), 409),
        ("title", json!("A  复核 / v1 "), 409),
        ("turnCount", json!(1), 409),
        ("turnCount", json!(-1), 400),
        ("updatedAt", json!(1), 409),
        ("updatedAt", json!(0), 400),
        ("force", json!(true), 400),
    ] {
        let mut stale = before.clone();
        stale[k] = v;
        post(&h, COMMAND, "ADMIN", stale, status).await;
    }
    archive(&h, &id, false).await;
    archive(&h, &id, true).await;
    let after = review(&h, &id).await;
    assert!(after["updatedAt"].as_i64() > before["updatedAt"].as_i64());
    post(&h, COMMAND, "ADMIN", before, 409).await;
    assert_eq!(cmd(&h, after).await, id);
}

#[tokio::test]
async fn cleanup_is_scoped_and_successful_receipt_replay_never_revives_data() {
    let (dir, h) = fresh();
    let kept = session(&h, json!(["steward"])).await;
    let create =
        json!({"type":"session.create","agentIds":["steward"],"title":"Remove me"}).to_string();
    let create_key = key();
    let created = response(&h, request(COMMAND, "ADMIN", &create, &create_key), 200).await;
    let id = created["id"].as_str().unwrap();
    let send = send(id, "temporary content").to_string();
    let send_key = key();
    let sent = response(&h, request(COMMAND, "ADMIN", &send, &send_key), 200).await;
    let turn = sent["id"].as_str().unwrap();
    let job = claim(&h).await;
    let mut done = finish(&job);
    done["context"] = json!("private-context");
    post(&h, FINISH, "NODE", done, 200).await;
    archive(&h, id, true).await;
    let deletion = review(&h, id).await.to_string();
    let receipt = key();
    h.transaction(|db, now| {
        db.execute("INSERT INTO turn_images VALUES('VO',?1,'[]')", [turn])?;
        db.execute("INSERT INTO turn_order VALUES('VO',?1,1)", [turn])?;
        db.execute(
            "INSERT INTO tool_requests(project,id,turn,session,actor,tool,expires,updated,state)
            VALUES('VO',?1,?2,?3,'a','Write',?4,?4,'cancelled')",
            params![key(), turn, id, now],
        )?;
        Ok(())
    })
    .unwrap();
    let deleted = response(&h, request(COMMAND, "ADMIN", &deletion, &receipt), 200).await;
    assert_eq!(deleted, created);
    let other = host(dir.path());
    for (body, token, result) in [
        (&create, &create_key, &created),
        (&send, &send_key, &sent),
        (&deletion, &receipt, &deleted),
    ] {
        assert_eq!(
            response(&other, request(COMMAND, "ADMIN", body, token), 200).await,
            *result
        );
    }
    response(
        &h,
        request(COMMAND, "ADMIN", &(deletion.clone() + " "), &receipt),
        409,
    )
    .await;
    response(&h, request(COMMAND, "ADMIN", &deletion, &key()), 404).await;
    assert_eq!(
        detail(&h, &kept).await["session"]["agentIds"],
        json!(["steward"])
    );
    assert_eq!(
        get(&h, SPACE).await["sessions"].as_array().unwrap().len(),
        1
    );
    h.transaction(|db,_|{
        let count:i64=db.query_row("SELECT
          (SELECT count(*) FROM sessions WHERE id=?1)+(SELECT count(*) FROM members WHERE session=?1)
          +(SELECT count(*) FROM turns WHERE session=?1)+(SELECT count(*) FROM turn_meta WHERE turn=?2)
          +(SELECT count(*) FROM turn_images WHERE batch=?2)+(SELECT count(*) FROM turn_order WHERE turn=?2)
          +(SELECT count(*) FROM tool_requests WHERE turn=?2)",params![id,turn],|r|r.get(0))?;
        assert_eq!(count,0);
        Ok(())
    }).unwrap();
}

#[tokio::test]
async fn refuses_import_receipts_foreign_references_and_unfinished_work() {
    let (_dir, h) = fresh();
    let id = session(&h, json!(["steward"])).await;
    let turn = cmd(&h, send(&id, "queued")).await;
    // Simulate a stale or inconsistent legacy count. Never cancel work as
    // a side effect of deletion, even if an archive flag was already set.
    h.transaction(|db, _| {
        db.execute("UPDATE sessions SET archived=1 WHERE id=?1", [&id])?;
        Ok(())
    })
    .unwrap();
    let remove = review(&h, &id).await;
    post(&h, COMMAND, "ADMIN", remove.clone(), 409).await;
    h.transaction(|db,now|{
        db.execute("UPDATE turns SET status='running',holder='node',lease=zeroblob(32),expires=?2 WHERE id=?1",params![turn,now+60_000])?;
        Ok(())
    }).unwrap();
    post(&h, COMMAND, "ADMIN", remove.clone(), 409).await;
    h.transaction(|db,now|{
        db.execute("UPDATE turns SET status='failed',holder=NULL,lease=NULL,expires=NULL WHERE id=?1",[&turn])?;
        db.execute("INSERT INTO tool_requests(project,id,turn,session,actor,tool,expires,updated,state,prompt)
            VALUES('VO',?1,?2,?3,'a','Write',?4,?4,'pending','{}')",params![key(),turn,id,now+60_000])?;
        Ok(())
    }).unwrap();
    post(&h, COMMAND, "ADMIN", remove.clone(), 409).await;
    h.transaction(|db,_|{
        db.execute("UPDATE tool_requests SET state='cancelled',prompt=NULL WHERE turn=?1",[&turn])?;
        db.execute_batch("CREATE TABLE vo_legacy_archives(source_hash TEXT PRIMARY KEY,confirmation TEXT,project TEXT,session TEXT)")?;
        db.execute("INSERT INTO vo_legacy_archives VALUES('hash','marker','VO',?1)",[&id])?;
        Ok(())
    }).unwrap();
    post(&h, COMMAND, "ADMIN", remove.clone(), 409).await;
    h.transaction(|db,_|{
        db.execute_batch("DELETE FROM vo_legacy_archives;
           CREATE TABLE retained(project TEXT,session TEXT,FOREIGN KEY(project,session) REFERENCES sessions(project,id))")?;
        db.execute("INSERT INTO retained VALUES('VO',?1)",[&id])?;
        Ok(())
    }).unwrap();
    post(&h, COMMAND, "ADMIN", remove, 409).await;
    assert_eq!(detail(&h, &id).await["turns"][0]["id"], turn);
    let count: i64 = h
        .transaction(|db, _| {
            Ok(db.query_row(
                "SELECT count(*) FROM tool_requests WHERE turn=?1",
                [&turn],
                |r| r.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(count, 1);
}
