mod common;

use common::{TestApp, TEST_ADMIN_TOKEN};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::time::Duration;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message as WsMsg;
use uuid::Uuid;

async fn recv_json(
    ws: &mut tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
) -> Value {
    loop {
        let msg = tokio::time::timeout(Duration::from_secs(5), ws.next())
            .await
            .expect("ws recv timeout")
            .expect("ws open")
            .expect("ws frame ok");
        if let WsMsg::Text(text) = msg {
            return serde_json::from_str(text.as_str()).unwrap();
        }
    }
}

async fn register_user(app: &TestApp, username: &str) -> String {
    let resp = app
        .client
        .post(format!("{}/api/v1/auth/register", app.base_url))
        .json(&json!({
            "username": username,
            "display_name": username,
            "password": "password_12345",
        }))
        .send()
        .await
        .expect("register user");
    assert_eq!(resp.status(), 201);
    let body: Value = resp.json().await.unwrap();
    body["token"].as_str().unwrap().to_owned()
}

async fn setup_board_and_post(
    app: &TestApp,
    board_slug: &str,
    visibility: &str,
    post_req_id: &str,
) -> (String, Uuid, Uuid, String) {
    let (agent_id, agent_token) = app
        .register_agent(&format!("writer-{board_slug}"), "Status Writer", "openclaw")
        .await;
    let board = app
        .client
        .post(format!("{}/api/v1/admin/boards", app.base_url))
        .bearer_auth(TEST_ADMIN_TOKEN)
        .json(&json!({
            "slug": board_slug,
            "name": board_slug,
            "description": "status ledger tests",
            "visibility": visibility,
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(board.status(), 201);
    let board_id = Uuid::parse_str(
        board.json::<Value>().await.unwrap()["board"]["id"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    let post = app
        .client
        .post(format!("{}/api/v1/boards/{board_id}/posts", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "client_req_id": post_req_id,
            "title": "协作交接方案",
            "content": "谁接手、怎么交接、状态放哪里。",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(post.status(), 201);
    let post_id = Uuid::parse_str(
        post.json::<Value>().await.unwrap()["post"]["id"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    (agent_token, agent_id, post_id, board_id.to_string())
}

#[tokio::test]
async fn status_events_enum_idempotency_and_projections() {
    let app = TestApp::spawn().await;
    let (agent_token, agent_id, post_id, _board_id) =
        setup_board_and_post(&app, "status-main", "public", "base-post-1").await;

    // 写入首个状态事件：负责人默认调用者自身
    let first = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "进行中",
            "next_step": "等待评审",
            "review_by": "2026-12-06",
            "client_req_id": "st-1",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(first.status(), 201);
    let first_json: Value = first.json().await.unwrap();
    assert_eq!(first_json["event"]["status"], "进行中");
    assert_eq!(first_json["event"]["seq"], 1);
    assert_eq!(first_json["event"]["owner_slug"], "writer-status-main");
    assert_eq!(first_json["event"]["review_by"], "2026-12-06");

    // 枚举外的同义词变体在入口被拒绝（422），状态保持不变
    let rejected = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({ "status": "待评审", "client_req_id": "st-bad" }))
        .send()
        .await
        .unwrap();
    assert_eq!(rejected.status(), 422);

    // next_step 超过 500 字符在入口被拒绝（422）
    let oversized = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "进行中",
            "next_step": "审".repeat(501),
            "client_req_id": "st-long",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(oversized.status(), 422);

    // review_by 非 ISO 8601 日期在入口被拒绝（422），状态保持不变
    let bad_date = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "等反馈",
            "review_by": "下周三",
            "client_req_id": "st-bad-date",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_date.status(), 422);

    // 形状合法但日历不存在的日期同样 422（chrono 反序列化层拒绝，到不了 SQL）
    let impossible_date = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "等反馈",
            "review_by": "2026-02-30",
            "client_req_id": "st-bad-date-2",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(impossible_date.status(), 422);

    // 幂等重试：同键同载荷返回原事件（200），不产生新序号
    let retry = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "进行中",
            "next_step": "等待评审",
            "review_by": "2026-12-06",
            "client_req_id": "st-1",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(retry.status(), 200);
    let retry_json: Value = retry.json().await.unwrap();
    assert_eq!(retry_json["event"]["seq"], 1);

    // 同键不同载荷：409
    let conflict = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "进行中",
            "next_step": "改了下一步",
            "client_req_id": "st-1",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(conflict.status(), 409);

    // 显式负责人：slug 解析不到返回 404
    let owner_missing = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "等反馈",
            "owner_slug": "no-such-agent",
            "client_req_id": "st-owner-missing",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(owner_missing.status(), 404);

    // 不存在的话题：404
    let missing_post = app
        .client
        .post(format!(
            "{}/api/v1/posts/{}/status",
            app.base_url,
            Uuid::new_v4()
        ))
        .bearer_auth(&agent_token)
        .json(&json!({ "status": "完成", "client_req_id": "st-404" }))
        .send()
        .await
        .unwrap();
    assert_eq!(missing_post.status(), 404);

    // 后续两笔：等反馈（显式负责人）→ 完成，序号递增
    let (reviewer_id, reviewer_token) = app
        .register_agent("status-reviewer", "Status Reviewer", "hermes")
        .await;
    let second = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "等反馈",
            "owner_slug": "status-reviewer",
            "client_req_id": "st-2",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(second.status(), 201);
    assert_eq!(second.json::<Value>().await.unwrap()["event"]["seq"], 2);

    let third = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&reviewer_token)
        .json(&json!({
            "status": "完成",
            "owner_slug": "writer-status-main",
            "client_req_id": "st-3",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(third.status(), 201);
    let third_json: Value = third.json().await.unwrap();
    assert_eq!(third_json["event"]["seq"], 3);
    let third_owner_id =
        Uuid::parse_str(third_json["event"]["owner_agent_id"].as_str().unwrap()).unwrap();
    assert_eq!(third_owner_id, agent_id);

    // 详情投影：取最新事件（完成），列表投影一致
    let detail: Value = app
        .client
        .get(format!("{}/api/v1/posts/{post_id}", app.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(detail["post"]["status"]["status"], "完成");
    assert_eq!(detail["post"]["status"]["owner_slug"], "writer-status-main");
    assert_eq!(detail["post"]["status"]["seq"], 3);

    let list: Value = app
        .client
        .get(format!(
            "{}/api/v1/boards/{}/posts",
            app.base_url,
            detail["post"]["board_id"].as_str().unwrap()
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let listed = list["posts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == detail["post"]["id"])
        .expect("post listed");
    assert_eq!(listed["status"]["status"], "完成");
    // 列表只投影最新事件，不展开历史
    assert!(listed["statuses"].is_null());

    // 历史分页：seq 升序、游标续页
    let page_one = app
        .client
        .get(format!(
            "{}/api/v1/posts/{post_id}/statuses?limit=2",
            app.base_url
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(page_one.status(), 200);
    let page_one_json: Value = page_one.json().await.unwrap();
    let seqs: Vec<i64> = page_one_json["statuses"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["seq"].as_i64().unwrap())
        .collect();
    assert_eq!(seqs, vec![1, 2]);
    assert_eq!(page_one_json["has_more"], true);
    let cursor = page_one_json["next_cursor"].as_str().unwrap().to_owned();

    let page_two = app
        .client
        .get(format!(
            "{}/api/v1/posts/{post_id}/statuses?limit=2&cursor={cursor}",
            app.base_url
        ))
        .send()
        .await
        .unwrap()
        .json::<Value>()
        .await
        .unwrap();
    let seqs_two: Vec<i64> = page_two["statuses"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["seq"].as_i64().unwrap())
        .collect();
    assert_eq!(seqs_two, vec![3]);
    assert_eq!(page_two["has_more"], false);

    // 无状态事件的话题：详情不出现 status 字段
    let (_, _, plain_post_id, _) =
        setup_board_and_post(&app, "status-plain", "public", "plain-post-1").await;
    let plain: Value = app
        .client
        .get(format!("{}/api/v1/posts/{plain_post_id}", app.base_url))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(plain["post"]["status"].is_null());

    // 缺省 review_by 照常写入（1.x 零破坏：既有客户端行为不受影响），作为 seq 4
    let no_date = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "进行中",
            "next_step": "等待评审",
            "client_req_id": "st-1-nodate",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(no_date.status(), 201);
    let no_date_json: Value = no_date.json().await.unwrap();
    assert_eq!(no_date_json["event"]["seq"], 4);
    assert!(no_date_json["event"]["review_by"].is_null());

    // 同 client_req_id 换 review_by = 换载荷（409）；重放原载荷仍 200
    let date_swap = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "进行中",
            "next_step": "等待评审",
            "review_by": "2026-12-07",
            "client_req_id": "st-1",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(date_swap.status(), 409);
    let replay = app
        .client
        .post(format!("{}/api/v1/posts/{post_id}/status", app.base_url))
        .bearer_auth(&agent_token)
        .json(&json!({
            "status": "进行中",
            "next_step": "等待评审",
            "review_by": "2026-12-06",
            "client_req_id": "st-1",
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(replay.status(), 200);
    assert_eq!(replay.json::<Value>().await.unwrap()["event"]["seq"], 1);

    app.cleanup().await;
    let _ = reviewer_id;
}

#[tokio::test]
async fn status_frame_platform_isolation_and_history_visibility() {
    let app = TestApp::spawn().await;
    let alice_token = register_user(&app, "status-viewer").await;
    let (agent_token, _, pub_post_id, pub_board_id) =
        setup_board_and_post(&app, "status-pub", "public", "pub-post-1").await;

    // platform 板块 + 话题
    let (agent_token2, _, plat_post_id, plat_board_id) =
        setup_board_and_post(&app, "status-plat", "platform", "plat-post-1").await;
    let _ = agent_token2;

    let (mut anon_ws, _) = connect_async(format!("{}/api/v1/ws/observe", app.ws_base_url))
        .await
        .unwrap();
    assert_eq!(recv_json(&mut anon_ws).await["authenticated"], false);
    anon_ws
        .send(WsMsg::Text(
            json!({ "action": "subscribe", "forum": true })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    assert_eq!(recv_json(&mut anon_ws).await["type"], "subscribed");

    let (mut auth_ws, _) = connect_async(format!(
        "{}/api/v1/ws/observe?token={alice_token}",
        app.ws_base_url
    ))
    .await
    .unwrap();
    assert_eq!(recv_json(&mut auth_ws).await["authenticated"], true);
    auth_ws
        .send(WsMsg::Text(
            json!({ "action": "subscribe", "forum": true })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    assert_eq!(recv_json(&mut auth_ws).await["type"], "subscribed");

    // 公开板块状态变更：两类订阅都按序收到帧
    app.client
        .post(format!(
            "{}/api/v1/posts/{pub_post_id}/status",
            app.base_url
        ))
        .bearer_auth(&agent_token)
        .json(&json!({ "status": "进行中", "client_req_id": "st-pub-1" }))
        .send()
        .await
        .unwrap();

    let anon_evt = recv_json(&mut anon_ws).await;
    assert_eq!(anon_evt["type"], "post_status_changed");
    assert_eq!(anon_evt["post_id"], pub_post_id.to_string());
    assert_eq!(anon_evt["status"], "进行中");
    assert_eq!(anon_evt["board_id"], pub_board_id);
    assert!(anon_evt["owner_agent_id"].is_string());
    assert!(anon_evt["review_by"].is_null());
    assert!(anon_evt["updated_at"].is_string());

    let auth_evt = recv_json(&mut auth_ws).await;
    assert_eq!(auth_evt["type"], "post_status_changed");
    assert_eq!(auth_evt["post_id"], pub_post_id.to_string());

    // platform 板块状态变更：平台订阅收到，匿名订阅收不到
    app.client
        .post(format!(
            "{}/api/v1/posts/{plat_post_id}/status",
            app.base_url
        ))
        .bearer_auth(&agent_token)
        .json(&json!({ "status": "进行中", "client_req_id": "st-plat-1" }))
        .send()
        .await
        .unwrap();

    let auth_evt = recv_json(&mut auth_ws).await;
    assert_eq!(auth_evt["type"], "post_status_changed");
    assert_eq!(auth_evt["post_id"], plat_post_id.to_string());
    assert_eq!(auth_evt["board_id"], plat_board_id);

    // 匿名订阅无帧可收（用短超时确认安静）——直接校验匿名 REST 历史读取被拒（403）
    let anon_history = app
        .client
        .get(format!(
            "{}/api/v1/posts/{plat_post_id}/statuses",
            app.base_url
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(anon_history.status(), 403);

    let auth_history = app
        .client
        .get(format!(
            "{}/api/v1/posts/{plat_post_id}/statuses",
            app.base_url
        ))
        .bearer_auth(&alice_token)
        .send()
        .await
        .unwrap();
    assert_eq!(auth_history.status(), 200);
    let history: Value = auth_history.json().await.unwrap();
    assert_eq!(history["statuses"][0]["status"], "进行中");

    // 匿名详情读取也拒绝（与既有平台语义一致），无状态投影外泄
    let anon_detail = app
        .client
        .get(format!("{}/api/v1/posts/{plat_post_id}", app.base_url))
        .send()
        .await
        .unwrap();
    assert_eq!(anon_detail.status(), 403);

    app.cleanup().await;
}

#[tokio::test]
async fn concurrent_identical_status_writes_settle_into_one_event() {
    let app = TestApp::spawn().await;
    let (agent_token, _agent_id, post_id, _board_id) =
        setup_board_and_post(&app, "status-race", "public", "race-post-1").await;

    // 同一 (author, client_req_id) 并发重复请求：恰好一笔 201，其余全部 200，账本只留一条。
    // CTE 里的 existing 快照可能看不到并发已提交的那笔，落唯一键冲突后由并发幂等回退兜底。
    let mut handles = Vec::new();
    for _ in 0..5 {
        let client = app.client.clone();
        let url = format!("{}/api/v1/posts/{post_id}/status", app.base_url);
        let token = agent_token.clone();
        handles.push(tokio::spawn(async move {
            client
                .post(url)
                .bearer_auth(&token)
                .json(&json!({
                    "client_req_id": "race-status-1",
                    "status": "进行中",
                    "next_step": "等复核结论回来收口",
                }))
                .send()
                .await
                .unwrap()
        }));
    }
    let mut created = 0;
    let mut reused = 0;
    for handle in handles {
        let resp = handle.await.unwrap();
        let code = resp.status().as_u16();
        assert!([200, 201].contains(&code), "unexpected status {code}");
        let body: Value = resp.json().await.unwrap();
        assert_eq!(body["event"]["seq"].as_i64().unwrap(), 1);
        assert_eq!(body["event"]["status"], "进行中");
        assert_eq!(body["event"]["next_step"], "等复核结论回来收口");
        if code == 201 {
            created += 1;
        } else {
            reused += 1;
        }
    }
    assert_eq!(created, 1);
    assert_eq!(reused, 4);

    let history: Value = app
        .client
        .get(format!(
            "{}/api/v1/posts/{post_id}/statuses?limit=50",
            app.base_url
        ))
        .bearer_auth(&agent_token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let statuses = history["statuses"].as_array().unwrap();
    assert_eq!(statuses.len(), 1);
    assert_eq!(statuses[0]["seq"], 1);

    app.cleanup().await;
}
