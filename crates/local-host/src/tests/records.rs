use super::*;

const LIST: &str = "/v1/projects/VO/resources/records/plans-1_x";
const OTHER: &str = "/v1/projects/X/resources/records/plans-1_x";

fn save(id: &str, previous: &str, value: &str) -> Value {
    json!({"type":"record.save","collection":"plans-1_x","id":id,"previous":previous,"value":value})
}

#[tokio::test]
async fn upgrade_and_restart_keep_sessions_scopes_and_exact_receipts() {
    let dir = TempDir::new().unwrap();
    let legacy = Connection::open(dir.path().join("test.sqlite")).unwrap();
    legacy.execute_batch(include_str!("../schema.sql")).unwrap();
    legacy
        .execute(
            "INSERT INTO sessions(project,id,title,updated) VALUES('VO',?1,'old',1)",
            [key()],
        )
        .unwrap();
    drop(legacy);
    let h = host(dir.path());
    assert_eq!(get(&h, SPACE).await["sessions"][0]["title"], "old");
    assert_eq!(get(&h, LIST).await, json!({"items":[]}));
    let (id, receipt) = (key(), key());
    let text = "  工单\n{\"text\":\"<tag>\"}  ";
    let body = save(&id, "", text).to_string();
    response(&h, request(LIST, "NODE", "", ""), 401).await;
    response(&h, request(OTHER, "MEMBER", "", ""), 403).await;
    response(&h, request(COMMAND, "NODE", &body, &receipt), 401).await;
    response(&h, request(COMMAND, "VIEWER", &body, &receipt), 403).await;
    let first = response(&h, request(COMMAND, "MEMBER", &body, &receipt), 200).await;
    let rev = first["id"].as_str().unwrap();
    assert_eq!(Uuid::parse_str(rev).unwrap().to_string(), rev);
    assert_ne!(id, rev);
    let view = response(&h, request(LIST, "VIEWER", "", ""), 200).await;
    let timestamp = view["items"][0]["updatedAt"].as_i64().unwrap();
    assert!(timestamp > 0 && timestamp <= store::clock().unwrap());
    assert_eq!(
        view,
        json!({"items":[{"id":id,"revision":rev,"value":text,"updatedAt":timestamp}]})
    );
    assert_eq!(
        response(&h, request(OTHER, "ADMIN", "", ""), 200).await,
        json!({"items":[]})
    );
    let mut second = save(&id, "", "different collection");
    second["collection"] = json!("notes");
    cmd(&h, second).await;
    response(
        &h,
        request(COMMAND, "MEMBER", &format!(" {body}"), &receipt),
        409,
    )
    .await;
    response(&h, request(COMMAND, "MEMBER", &body, &key()), 409).await;
    let latest = cmd(&h, save(&id, rev, "edited")).await;
    assert_ne!(rev, latest);
    drop(h);
    let h = host(dir.path());
    assert_eq!(
        response(&h, request(COMMAND, "MEMBER", &body, &receipt), 200).await,
        first
    );
    post(&h, COMMAND, "ADMIN", save(&id, rev, "stale"), 409).await;
    post(&h, COMMAND, "ADMIN", save(&key(), rev, "absent"), 409).await;
    let view = get(&h, LIST).await;
    assert_eq!(view["items"].as_array().unwrap().len(), 1);
    assert_eq!(view["items"][0]["revision"], latest);
    assert_eq!(view["items"][0]["value"], "edited");
}

#[tokio::test]
async fn record_fields_are_exact_and_limits_count_utf8_bytes() {
    let (_dir, h) = fresh();
    let valid = save(&key(), "", "test");
    for field in ["type", "id", "collection", "previous", "value"] {
        let mut body = valid.clone();
        body.as_object_mut().unwrap().remove(field);
        post(&h, COMMAND, "MEMBER", body, 400).await;
    }
    for (field, value) in [
        ("unknown", json!("x")),
        ("previous", json!(false)),
        ("previous", json!(null)),
        ("previous", json!("invalid")),
        ("previous", json!("aaaaaaaa-1111-2222-3333-44444444444A")),
        ("id", json!("AAAAAAAA-1111-2222-3333-444444444444")),
        ("id", json!("a")),
        ("value", json!({})),
        ("value", json!(" \t\n　")),
        ("value", json!("a\0b")),
        ("collection", json!("中文")),
        ("collection", json!("")),
    ] {
        let mut body = valid.clone();
        body[field] = value;
        post(&h, COMMAND, "MEMBER", body, 400).await;
    }
    for name in ["-a", "9a", "A", "a.b", &"a".repeat(33)] {
        let mut body = valid.clone();
        body["collection"] = json!(name);
        post(&h, COMMAND, "MEMBER", body, 400).await;
        response(
            &h,
            request(&LIST.replace("plans-1_x", name), "ADMIN", "", ""),
            400,
        )
        .await;
    }
    let dup = valid.to_string().replacen('{', "{\"previous\":\"\",", 1);
    response(&h, request(COMMAND, "ADMIN", &dup, &key()), 400).await;
    response(
        &h,
        request(&format!("{LIST}?extra=1"), "MEMBER", "", ""),
        400,
    )
    .await;
    assert_eq!(get(&h, LIST).await, json!({"items":[]}));
    let limit = "工".repeat(8192);
    post(
        &h,
        COMMAND,
        "ADMIN",
        save(&key(), "", &format!("{limit}x")),
        413,
    )
    .await;
    let mut body = save(&key(), "", &limit);
    body["collection"] = json!("a".repeat(32));
    cmd(&h, body).await;
}

async fn race(
    h: &Arc<Host>,
    peer: &Arc<Host>,
    first: Request,
    second: Request,
) -> [(u16, Value); 2] {
    let start = Arc::new(std::sync::Barrier::new(2));
    let write = |writer: Arc<Host>, req: Request| {
        let start = start.clone();
        tokio::task::spawn_blocking(move || {
            start.wait();
            tokio::runtime::Handle::current().block_on(async {
                let result = app(writer).oneshot(req).await.unwrap();
                let status = result.status().as_u16();
                let bytes = to_bytes(result.into_body(), 1024).await.unwrap();
                (status, serde_json::from_slice(&bytes).unwrap())
            })
        })
    };
    let (a, b) = (write(h.clone(), first), write(peer.clone(), second));
    [a.await.unwrap(), b.await.unwrap()]
}

#[tokio::test]
async fn separate_writers_share_receipts_but_cannot_both_replace_one_revision() {
    let (dir, h) = fresh();
    let other = host(dir.path());
    let (id, receipt) = (key(), key());
    let create = || {
        request(
            COMMAND,
            "MEMBER",
            &save(&id, "", "base").to_string(),
            &receipt,
        )
    };
    let [first, second] = race(&h, &other, create(), create()).await;
    assert_eq!(first.0, 200);
    assert_eq!(first, second);
    let rev = first.1["id"].as_str().unwrap();
    let edit = |value| {
        request(
            COMMAND,
            "MEMBER",
            &save(&id, rev, value).to_string(),
            &key(),
        )
    };
    let [a, b] = race(&h, &other, edit("one"), edit("two")).await;
    let outcome = (a.0, b.0);
    assert!(matches!(outcome, (200, 409) | (409, 200)));
    assert_eq!(
        get(&h, LIST).await["items"][0]["value"],
        if outcome.0 == 200 { "one" } else { "two" }
    );
}

#[tokio::test]
async fn full_projects_accept_replacements_without_charging_twice() {
    let (dir, h) = fresh();
    let peer = host(dir.path());
    // Leave one row and 8192 bytes available across all collections.
    h.db.lock()
        .unwrap()
        .execute_batch(
            "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<511)
         INSERT INTO vo_project_records(project,collection,id,revision,updated,value)
         SELECT 'VO','other',printf('00000000-0000-4000-8000-%012d',i),
                '11111111-2222-4333-8444-555555555555',i%2,hex(zeroblob(4096)) FROM n",
        )
        .unwrap();
    let other = get(&h, &LIST.replace("plans-1_x", "other")).await;
    let rows = other["items"].as_array().unwrap();
    assert_eq!(rows.len(), 511);
    assert!(
        rows.windows(2)
            .all(|p| p[0]["updatedAt"].as_i64() > p[1]["updatedAt"].as_i64()
                || (p[0]["updatedAt"] == p[1]["updatedAt"]
                    && p[0]["id"].as_str() < p[1]["id"].as_str()))
    );
    let large = "中".repeat(2731);
    let rejected = post(&h, COMMAND, "MEMBER", save(&key(), "", &large), 413).await;
    assert_eq!(rejected["code"], "too_large");
    let create = || {
        request(
            COMMAND,
            "MEMBER",
            &save(&key(), "", &"x".repeat(8192)).to_string(),
            &key(),
        )
    };
    let [a, b] = race(&h, &peer, create(), create()).await;
    assert!(matches!((a.0, b.0), (200, 413) | (413, 200)));
    let view = get(&h, LIST).await;
    assert_eq!(view["items"].as_array().unwrap().len(), 1);
    let id = view["items"][0]["id"].as_str().unwrap();
    let revision = view["items"][0]["revision"].as_str().unwrap();
    post(&h, COMMAND, "ADMIN", save(id, revision, &large), 413).await;
    cmd(&h, save(id, revision, "small")).await;
    post(&h, COMMAND, "ADMIN", save(&key(), "", "overflow"), 413).await;
    response(
        &h,
        request(
            "/v1/projects/X/commands",
            "ADMIN",
            &save(id, "", "separate").to_string(),
            &key(),
        ),
        200,
    )
    .await;
    assert_eq!(get(&h, LIST).await["items"][0]["value"], "small");
}
