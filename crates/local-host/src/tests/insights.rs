use super::*;
use rusqlite::params;

const REPORT: &str = "/v1/projects/VO/resources/insights/current";
const OTHER: &str = "/v1/projects/X/resources/insights/current";

#[tokio::test]
async fn only_project_members_see_the_fixed_anonymous_summary() {
    let (_dir, h) = fresh();
    let empty = response(&h, request(REPORT, "VIEWER", "", ""), 200).await;
    assert_eq!(empty["schemaVersion"], 1);
    assert_eq!(empty["members"], 3);
    assert_eq!(empty["agents"], 1);
    assert_eq!(empty["total"]["reported"], 0);
    assert_eq!(empty["node"], json!({"online":false,"engines":[]}));
    assert_eq!(empty["days"].as_array().unwrap().len(), 30);
    response(&h, request(OTHER, "MEMBER", "", ""), 403).await;
    response(&h, request(REPORT, "NODE", "", ""), 401).await;
    let mut device = request(REPORT, "", "", "");
    device
        .headers_mut()
        .insert("authorization", "Device test".parse().unwrap());
    response(&h, device, 401).await;
    response(
        &h,
        request(&format!("{REPORT}?days=30"), "ADMIN", "", ""),
        400,
    )
    .await;
    response(
        &h,
        request(&REPORT.replace("current", "other"), "ADMIN", "", ""),
        404,
    )
    .await;

    let role = cmd(
        &h,
        json!({"type":"agent.create","engine":"claude","name":"Secret agent","role":"Secret role"}),
    )
    .await;
    let id = session(&h, json!([role])).await;
    cmd(
        &h,
        json!({"type":"turn.send","id":id,"text":"private text","agentId":role}),
    )
    .await;
    let job = claim(&h).await;
    assert_eq!(get(&h, REPORT).await["total"]["running"], 1);
    let mut data = finish(&job);
    data["status"] = json!("failed");
    data["error"] = json!("context_error");
    data["usage"] = json!({"input":0,"output":0});
    post(&h, FINISH, "NODE", data, 200).await;
    cmd(
        &h,
        json!({"type":"turn.send","id":id,"text":"waiting","agentId":role}),
    )
    .await;
    assert_eq!(get(&h, REPORT).await["total"]["queued"], 1);
    cmd(&h, json!({"type":"session.clear","id":id,"turnCount":2})).await;
    cmd(&h, json!({"type":"session.archive","id":id,"value":true})).await;

    let report = get(&h, REPORT).await;
    assert_eq!(report["sessions"], 1);
    assert_eq!(report["archived"], 1);
    assert_eq!(report["agents"], 2);
    assert_eq!(
        report["node"],
        json!({"online":true,"engines":["codex","claude"]})
    );
    assert_eq!(
        report["total"],
        json!({"turns":2,"queued":0,"running":0,"cancelling":0,
       "cancelled":1,"succeeded":0,"failed":1,"interrupted":0,"contextErrors":1,
       "reported":1,"input":"0","output":"0"})
    );
    assert_eq!(report["engines"]["claude"], report["total"]);
    assert_eq!(report["engines"]["codex"], empty["total"]);
    let body = report.to_string();
    for secret in [
        &id,
        &role,
        "private text",
        "Secret agent",
        "Secret role",
        "desk",
        "context_error",
        "新会话",
        "完成",
    ] {
        assert!(!body.contains(secret))
    }
    let other = response(&h, request(OTHER, "ADMIN", "", ""), 200).await;
    assert_eq!(other["total"], empty["total"]);
    h.transaction(|db, _| {
        db.execute("UPDATE nodes SET seen=0 WHERE project='VO'", [])?;
        Ok(())
    })
    .unwrap();
    assert_eq!(get(&h, REPORT).await["node"], empty["node"]);
}

#[tokio::test]
async fn utc_buckets_include_today_and_exclude_the_previous_day() {
    let (_dir, h) = fresh();
    let sid = session(&h, json!(["steward"])).await;
    let summary=h.transaction(|db,_|{
        let now=1_735_689_600_000i64; // 2025-01-01 00:00 UTC
        let day=86_400_000;
        for (i,age) in [0,6*day,6*day+1,29*day,29*day+1].iter().enumerate(){
            db.execute("INSERT INTO turns(project,session,id,seq,agent,author,text,status,created,updated)
                VALUES('VO',?1,?2,?3,'steward','a','sample','cancelled',?4,?5)",
                params![sid,key(),i as i64+1,now-age,now])?;
        }
        crate::insights::read(db,"VO",3,true,now,&||false)
    }).unwrap();
    assert_eq!(summary["total"]["turns"], 5);
    assert_eq!(summary["last7"]["turns"], 2);
    assert_eq!(summary["last30"]["turns"], 4);
    assert_eq!(summary["days"][0]["date"], "2024-12-03");
    assert_eq!(summary["days"][0]["turns"], 1);
    assert_eq!(summary["days"][29]["date"], "2025-01-01");
    assert_eq!(summary["days"][29]["turns"], 1);
}

async fn seed_volume(h: &Arc<Host>, usage: &str) {
    let sid = session(h, json!(["steward"])).await;
    h.transaction(|db, now| {
        db.execute(
            "WITH RECURSIVE series(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM series WHERE n<25000)
            INSERT INTO turns(project,session,id,seq,agent,author,text,status,created,updated,usage,answer)
            SELECT 'VO',?1,printf('00000000-0000-4000-8000-%012x',n),n,'steward','a','OK',
            'succeeded',?2,?2,?3,?4 FROM series",
            params![sid, now, usage, "普通消息思考".repeat(8)],
        )?;
        db.execute("UPDATE sessions SET count=25000 WHERE project='VO' AND id=?1",[sid])?;
        Ok(())
    })
    .unwrap();
}

#[tokio::test]
async fn exact_large_usage_keeps_the_writer_free_and_the_response_small() {
    let (dir, h) = fresh();
    seed_volume(&h, r#"{"input":9007199254740991,"output":3}"#).await;
    let mut writer = store::open(&dir.path().join("test.sqlite"), &h.policy).unwrap();
    let tx = writer
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .unwrap();
    tx.execute(
        "UPDATE turns SET usage=NULL WHERE project='VO' AND seq=1",
        [],
    )
    .unwrap();
    let summary = get(&h, REPORT).await;
    assert_eq!(summary["total"]["turns"], 25_000);
    assert_eq!(summary["total"]["reported"], 25_000);
    assert_eq!(
        summary["total"]["input"],
        (9_007_199_254_740_991u128 * 25_000).to_string()
    );
    assert_eq!(summary["total"]["output"], "75000");
    assert!(summary.to_string().len() < 16 * 1024);
    tx.rollback().unwrap();
    let stopped = crate::insights::read(&writer, "VO", 3, true, store::clock().unwrap(), &|| true);
    assert!(matches!(stopped, Err(Error::Unavailable)));
}

// Optional in-process timings. Leave headroom under the local Host's 32
// in-flight request cap to exercise the normal space endpoint concurrently.
#[tokio::test]
#[ignore = "run the synthetic workload in release mode"]
async fn measure_local_history_reads() {
    use std::time::Instant;
    use tokio::{sync::Barrier, task::JoinSet};

    let (_dir, host) = fresh();
    seed_volume(&host, r#"{"input":1599,"output":671}"#).await;
    for workload in ["report", "common", "absent"] {
        for readers in [1, 8, 24] {
            let mut jobs = JoinSet::new();
            let barrier = Arc::new(Barrier::new(readers + 1));
            for _ in 0..readers {
                let host = host.clone();
                let start = barrier.clone();
                jobs.spawn(async move {
                    start.wait().await;
                    let begin = Instant::now();
                    if workload == "report" {
                        let data = get(&host, REPORT).await;
                        assert_eq!(data["total"]["turns"], 25_000);
                    } else {
                        let query = if workload == "common" {
                            "ok"
                        } else {
                            "missing"
                        };
                        let page = post(
                            &host,
                            "/v1/projects/VO/lookup",
                            "VIEWER",
                            json!({"query":query}),
                            200,
                        )
                        .await;
                        assert_eq!(
                            page["scanned"],
                            if workload == "common" { 20 } else { 4096 }
                        );
                    }
                    begin.elapsed()
                });
            }
            barrier.wait().await;
            let mut space_max = Duration::ZERO;
            for _ in 0..10 {
                tokio::task::yield_now().await;
                let begin = Instant::now();
                get(&host, SPACE).await;
                space_max = space_max.max(begin.elapsed());
            }
            let mut times = jobs.join_all().await;
            times.sort();
            let p95 = times[(times.len() * 95).div_ceil(100) - 1];
            eprintln!(
                "{workload}, {readers} readers, P95 {p95:?}, interleaved space max {space_max:?}"
            );
        }
    }
}
