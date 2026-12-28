use super::*;

const INBOX: &str = "/v1/projects/VO/resources/inbox/current";

#[tokio::test]
async fn decisions_belong_to_the_sender_and_grants_are_consumed_once() {
    let (_tmp, h) = fresh();
    let agent = cmd(
        &h,
        json!({"type":"agent.create","name":"A","role":"ops","engine":"claude"}),
    )
    .await;
    let sid = session(&h, json!([agent])).await;
    let turn = post(&h, COMMAND, "MEMBER", send(&sid, "proposal"), 200).await["id"].clone();
    let job = claim(&h).await;
    let ask = key();
    let beat = json!({"id":turn,"lease":job["lease"],"request":{"id":ask,"tool":"Write","path":"src/a.ts","bytes":8,"removed":0,"all":false}});
    let reply = json!({"type":"turn.respond","id":turn,"requestId":ask,"allow":true});
    post(&h, BEAT, "NODE", beat.clone(), 200).await;
    let member = get(&h, INBOX).await;
    assert_eq!(member["items"][0]["request"], beat["request"]);
    let admin = response(&h, request(INBOX, "ADMIN", "", ""), 200).await;
    assert_eq!(admin["items"], json!([]));
    post(&h, COMMAND, "ADMIN", reply.clone(), 403).await;
    post(&h, COMMAND, "MEMBER", reply.clone(), 200).await;
    post(&h, COMMAND, "MEMBER", reply, 409).await;
    let mut changed = beat.clone();
    changed["request"]["path"] = json!("src/b.ts");
    post(&h, BEAT, "NODE", changed, 409).await;
    let allowed = post(&h, BEAT, "NODE", beat.clone(), 200).await;
    assert_eq!(allowed["decision"], json!({"id":ask,"allow":true}));
    let stale = post(&h, BEAT, "NODE", beat, 200).await;
    assert_eq!(stale["decision"]["allow"], false);
    assert!(!get(&h, INBOX).await.to_string().contains("src/a.ts"));
    assert!(!detail(&h, &sid).await.to_string().contains(&ask));
    post(&h, FINISH, "NODE", finish(&job), 200).await;
}

#[tokio::test]
async fn expired_prompts_and_lost_leases_clear_their_private_payloads() {
    let (_tmp, h) = fresh();
    let agent = cmd(
        &h,
        json!({"type":"agent.create","name":"A","role":"ops","engine":"claude"}),
    )
    .await;
    let sid = session(&h, json!([agent])).await;
    let turn = post(&h, COMMAND, "MEMBER", send(&sid, "review"), 200).await["id"].clone();
    let job = claim(&h).await;
    for lost in [false, true] {
        let ask = key();
        let beat = json!({"id":turn,"lease":job["lease"],"request":{"id":ask,"tool":"Edit","path":"src/a.ts","bytes":8,"removed":12,"all":true}});
        post(&h, BEAT, "NODE", beat.clone(), 200).await;
        let sql = if lost {
            "UPDATE turns SET expires=0 WHERE lease IS NOT NULL"
        } else {
            "UPDATE tool_requests SET expires=0"
        };
        h.db.lock().unwrap().execute(sql, []).unwrap();
        let inbox = get(&h, INBOX).await;
        assert_eq!(inbox["items"], json!([]));
        let expected = if lost { "cancelled" } else { "expired" };
        assert!(
            inbox["recent"]
                .as_array()
                .unwrap()
                .iter()
                .any(|r| r["id"] == ask && r["state"] == expected)
        );
        let reply = json!({"type":"turn.respond","id":turn,"requestId":ask,"allow":true});
        post(&h, COMMAND, "MEMBER", reply, 409).await;
        let result = post(&h, BEAT, "NODE", beat, if lost { 409 } else { 200 }).await;
        if !lost {
            assert_eq!(result["decision"]["allow"], false);
        }
        let left:i64=h.db.lock().unwrap().query_row("SELECT count(*) FROM tool_requests WHERE prompt IS NOT NULL OR response IS NOT NULL", [], |r|r.get(0)).unwrap();
        assert_eq!(left, 0);
    }
}
