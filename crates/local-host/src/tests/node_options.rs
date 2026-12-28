use super::*;

fn declares(inputs: Value) -> Value {
    let mut v = poll("desk");
    v["inputs"] = inputs;
    v
}

#[tokio::test]
async fn declarations_are_specific_to_live_registration() {
    let (_dir, h) = fresh();
    assert_eq!(get(&h, SPACE).await["inputs"], json!([]));
    let v = declares(json!(["jpeg", "effort"]));
    post(&h, POLL, "NODE", v.clone(), 200).await;
    let space = response(&h, request(SPACE, "VIEWER", "", ""), 200).await;
    assert_eq!(space["engines"], json!(["codex", "claude"]));
    assert_eq!(space["inputs"], json!(["effort", "jpeg"]));
    assert_eq!(space.as_object().unwrap().len(), 4);
    assert_eq!(
        response(&h, request("/v1/projects/X/space", "ADMIN", "", ""), 200).await["inputs"],
        json!([])
    );
    for invalid in [
        json!([]),
        json!(null),
        json!(["jpeg", "jpeg"]),
        json!(["other"]),
    ] {
        post(&h, POLL, "NODE", declares(invalid), 400).await;
    }
    post(&h, POLL, "NODE", poll("another"), 409).await;
    assert_eq!(get(&h, SPACE).await, space);
    assert_eq!(claim(&h).await, Value::Null);
    assert_eq!(get(&h, SPACE).await["inputs"], json!([]));

    let sid = session(&h, json!(["steward"])).await;
    cmd(&h, send(&sid, "hello")).await;
    let job = post(&h, POLL, "NODE", v, 200).await;
    let beat = json!({"id":job["id"],"lease":job["lease"]});
    assert_eq!(
        post(&h, POLL, "NODE", declares(json!(["jpeg"])), 200).await,
        Value::Null
    );
    let age = || {
        h.transaction(|db, _| {
            db.execute("UPDATE nodes SET seen=seen-2000 WHERE project='VO'", [])?;
            db.execute(
                "UPDATE vo_node_inputs SET seen=seen-2000 WHERE project='VO'",
                [],
            )?;
            Ok(())
        })
        .unwrap()
    };
    age();
    post(&h, BEAT, "NODE", beat, 200).await;
    assert_eq!(get(&h, SPACE).await["inputs"], json!(["jpeg"]));
    age();
    post(&h, FINISH, "NODE", finish(&job), 200).await;
    assert_eq!(get(&h, SPACE).await["inputs"], json!(["jpeg"]));

    h.transaction(|db, now| {
        let seen: i64 = db.query_row("SELECT seen FROM nodes WHERE project='VO'", [], |r| {
            r.get(0)
        })?;
        assert_eq!(
            store::space(db, "VO", seen + 44_999, true)?["inputs"],
            json!(["jpeg"])
        );
        for (at, configured) in [(seen + 45_000, true), (now, false)] {
            let offline = store::space(db, "VO", at, configured)?;
            assert_eq!(offline["engines"], json!([]));
            assert_eq!(offline["inputs"], json!([]));
        }
        // Simulate a write by a pre-extension Host. A stale marker is not
        // evidence that the current node accepts an image.
        db.execute("UPDATE nodes SET seen=seen-1 WHERE project='VO'", [])?;
        let previous = store::space(db, "VO", now, true)?;
        assert_eq!(previous["engines"], json!(["codex", "claude"]));
        assert_eq!(previous["inputs"], json!([]));
        db.execute("UPDATE nodes SET seen=1 WHERE project='VO'", [])?;
        Ok(())
    })
    .unwrap();
    post(&h, POLL, "NODE", poll("other"), 200).await;
    assert_eq!(get(&h, SPACE).await["inputs"], json!([]));
    h.transaction(|db, _| {
        db.execute("DELETE FROM nodes WHERE project='VO'", [])?;
        let count: i64 = db.query_row("SELECT count(*) FROM vo_node_inputs", [], |r| r.get(0))?;
        assert_eq!(count, 0);
        Ok(())
    })
    .unwrap();
}

#[tokio::test]
async fn v1_node_without_input_metadata_survives_migration_and_restart() {
    let dir = TempDir::new().unwrap();
    {
        let db = rusqlite::Connection::open(dir.path().join("test.sqlite")).unwrap();
        db.execute_batch(include_str!("../schema.sql")).unwrap();
        db.execute(
            "INSERT INTO nodes VALUES ('VO','desk','[\"codex\"]',?1)",
            [store::clock().unwrap()],
        )
        .unwrap();
    }
    let h = host(dir.path());
    let space = get(&h, SPACE).await;
    assert_eq!(space["engines"], json!(["codex"]));
    assert_eq!(space["inputs"], json!([]));
    post(&h, POLL, "NODE", declares(json!(["effort"])), 200).await;
    drop(h);
    let h = host(dir.path());
    assert_eq!(get(&h, SPACE).await["inputs"], json!(["effort"]));
    h.transaction(|db, _| {
        let supported: bool = db.query_row(
            "SELECT NOT EXISTS(SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger'))",
            [],
            |r| r.get(0),
        )?;
        assert!(supported);
        Ok(())
    })
    .unwrap();
}
