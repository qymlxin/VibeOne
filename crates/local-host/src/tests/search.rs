use super::*;
use rusqlite::params;

const LOOKUP: &str = "/v1/projects/VO/lookup";

fn seed(h: &Host, id: &str, count: i64, answer: &str) {
    h.transaction(|db,now|{
        db.execute("WITH RECURSIVE series(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM series WHERE n<?1)
            INSERT INTO turns(project,session,id,seq,agent,author,text,status,created,updated,answer,steps)
            SELECT 'VO',?2,printf('00000000-0000-4000-8000-%012x',n),n,'steward','a','OK',
              'succeeded',?3,?3,?4,'[{\"kind\":\"tool\",\"text\":\"private marker\"}]' FROM series",
            params![count,id,now,answer])?;
        db.execute("UPDATE sessions SET count=?1 WHERE project='VO' AND id=?2",params![count,id])?;
        Ok(())
    }).unwrap()
}

#[tokio::test]
async fn late_literal_match_is_reachable_through_disjoint_windows() {
    let (dir, h) = fresh();
    let sid = session(&h, json!(["steward"])).await;
    seed(&h, &sid, 25_000, "ordinary answer");
    let mut writer = store::open(&dir.path().join("test.sqlite"), &h.policy).unwrap();
    writer
        .execute(
            "UPDATE turns SET answer=?1 WHERE project='VO' AND seq=1",
            [format!("{}中_%MiXeD{}", "问".repeat(150), "答".repeat(160))],
        )
        .unwrap();
    // A pending write can neither block the independent reader nor leak its
    // uncommitted draft into the read-only snapshot.
    let tx = writer
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .unwrap();
    tx.execute(
        "UPDATE turns SET answer='uncommitted' WHERE project='VO' AND seq=1",
        [],
    )
    .unwrap();
    let mut input = json!({"query":" 中_%mixed "});
    let mut visited = 0;
    for n in 0..7 {
        let page = post(&h, LOOKUP, "VIEWER", input.clone(), 200).await;
        let count = page["scanned"].as_i64().unwrap();
        assert!(count > 0 && count <= 4096);
        visited += count;
        if n != 6 {
            assert_eq!(page["items"], json!([]));
            assert!(commands::uuid(page["before"].as_str().unwrap()));
            input["before"] = page["before"].clone();
        } else {
            let hit = &page["items"][0];
            assert_eq!(hit["sessionId"], sid);
            assert_eq!(hit["source"], "answer");
            assert_eq!(hit["seq"], 1);
            assert_eq!(hit.as_object().unwrap().len(), 6);
            assert_eq!(
                hit["snippet"],
                format!("…{}中_%MiXeD{}…", "问".repeat(40), "答".repeat(40))
            );
            assert!(page.get("before").is_none());
        }
    }
    assert_eq!(visited, 25_000);
    tx.rollback().unwrap();
    let first = post(&h, LOOKUP, "MEMBER", json!({"query":"ok"}), 200).await;
    assert_eq!(first["items"].as_array().unwrap().len(), 20);
    assert_eq!(first["scanned"], 20);
    assert_eq!(first["items"][0]["seq"], 25_000);
    assert_eq!(first["items"][19]["seq"], 24_981);
    cmd(&h, send(&sid, "OK")).await;
    let next = json!({"query":"OK","before":first["before"]});
    let second = post(&h, LOOKUP, "ADMIN", next.clone(), 200).await;
    assert_eq!(second["items"][0]["seq"], 24_980);
    post(&h, "/v1/projects/X/lookup", "ADMIN", next, 404).await;
}

#[tokio::test]
async fn limits_long_text_and_omits_archives_and_tool_steps() {
    let (_dir, h) = fresh();
    let sid = session(&h, json!(["steward"])).await;
    seed(&h, &sid, 12, &"界".repeat(43_690));
    let first = post(&h, LOOKUP, "VIEWER", json!({"query":"界"}), 200).await;
    assert_eq!(first["scanned"], 8);
    assert_eq!(first["items"][0]["snippet"], "界".repeat(41) + "…");
    let second = post(
        &h,
        LOOKUP,
        "VIEWER",
        json!({"query":"界","before":first["before"]}),
        200,
    )
    .await;
    assert_eq!(second["scanned"], 4);
    assert!(second.get("before").is_none());
    let hidden = post(&h, LOOKUP, "VIEWER", json!({"query":"private marker"}), 200).await;
    assert_eq!(hidden["items"], json!([]));
    cmd(&h, json!({"type":"session.archive","id":sid,"value":true})).await;
    let archived = post(&h, LOOKUP, "VIEWER", json!({"query":"OK"}), 200).await;
    assert_eq!(archived["items"], json!([]));
}

#[tokio::test]
async fn lookup_is_primary_project_only_and_never_accepts_url_terms() {
    let (_dir, h) = fresh();
    let input = json!({"query":"keyword"});
    let mut r = request(LOOKUP, "MEMBER", &input.to_string(), "");
    r.headers_mut().remove("origin");
    response(&h, r, 403).await;
    let mut r = request(LOOKUP, "", &input.to_string(), "");
    r.headers_mut()
        .insert("authorization", "Device test".parse().unwrap());
    response(&h, r, 401).await;
    post(&h, LOOKUP, "NODE", input.clone(), 401).await;
    post(&h, "/v1/projects/X/lookup", "MEMBER", input.clone(), 403).await;
    post(&h, &format!("{LOOKUP}?q"), "ADMIN", input.clone(), 400).await;
    response(
        &h,
        request(LOOKUP, "ADMIN", &input.to_string(), &key()),
        400,
    )
    .await;
    for v in [
        json!({}),
        json!({"query":"   "}),
        json!({"query":"line\nbreak"}),
        json!({"query":"界".repeat(81)}),
        json!({"query":"ok","before":"1234"}),
        json!({"query":"ok","project":"X"}),
    ] {
        post(&h, LOOKUP, "ADMIN", v, 400).await;
    }
    post(&h, LOOKUP, "ADMIN", json!({"query":"a".repeat(1025)}), 413).await;
    response(
        &h,
        request(LOOKUP, "ADMIN", r#"{"query":"one","query":"two"}"#, ""),
        400,
    )
    .await;
}
