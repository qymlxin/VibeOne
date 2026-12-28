use super::*;

const FIRST: &str = "/v1/me/activity/all/0";

#[tokio::test]
async fn activity_filters_before_counting_and_keeps_pages_stable() {
    let (_dir, h) = fresh();
    let empty = json!({"items":[],"counts":{"active":0,"waiting":0,"recent":0}});
    assert_eq!(get(&h, FIRST).await, empty);
    h.transaction(|db,now|{
        db.execute("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<26)
        INSERT INTO sessions(project,id,title,updated,paused,archived)
        SELECT 'VO',printf('00000000-0000-4000-8000-%012d',i),printf('t%02d',i),?1,i=25,i=26 FROM n",[now])?;
        db.execute("INSERT INTO sessions(project,id,title,updated) VALUES ('X','elsewhere','private',?1)",[now])?;
        Ok(())
    }).unwrap();
    let first = response(&h, request(FIRST, "VIEWER", "", ""), 200).await;
    assert_eq!(first["counts"], json!({"active":0,"waiting":1,"recent":24}));
    assert_eq!(first["items"].as_array().unwrap().len(), 24);
    assert_eq!(first["items"][0]["title"], "t25");
    assert_eq!(first["items"][1]["title"], "t01");
    assert_eq!(first["items"][0].as_object().unwrap().len(), 7);
    let next = get(&h, "/v1/me/activity/all/1").await;
    assert_eq!(next["items"].as_array().unwrap().len(), 1);
    assert_eq!(next["items"][0]["title"], "t24");
    let admin = response(
        &h,
        request("/v1/me/activity/recent/1", "ADMIN", "", ""),
        200,
    )
    .await;
    assert_eq!(admin["items"][0]["title"], "private");
    let past = get(&h, "/v1/me/activity/active/999999").await;
    assert_eq!(past["items"], json!([]));
    assert_eq!(past["counts"], first["counts"]);
    for tail in [
        "all/-1",
        "all/00",
        "other/0",
        "all/1000000",
        "all/+2",
        "all/1?session=x",
    ] {
        response(
            &h,
            request(&format!("/v1/me/activity/{tail}"), "MEMBER", "", ""),
            400,
        )
        .await;
    }
    response(&h, request(FIRST, "NODE", "", ""), 401).await;
    response(&h, request(FIRST, "MEMBER", "", &key()), 400).await;
}

#[test]
fn empty_read_bursts_cannot_consume_the_incoming_body_budget() {
    let budget = Admission::new();
    let read = request(FIRST, "ADMIN", "", "");
    let write = request(COMMAND, "MEMBER", "{}", &key());
    let body = HttpRequest::builder()
        .method("GET")
        .header("content-length", "0")
        .body(Body::from("data"))
        .unwrap();
    let reads: Vec<_> = (0..64).map(|_| budget.enter(&read).unwrap()).collect();
    assert!(budget.enter(&read).is_none());
    let writes: Vec<_> = (0..32).map(|_| budget.enter(&write).unwrap()).collect();
    assert!(budget.enter(&write).is_none());
    drop(reads);
    assert!(budget.enter(&read).is_some());
    assert!(budget.enter(&body).is_none());
    drop(writes);
    assert!(budget.enter(&body).is_some());
}
