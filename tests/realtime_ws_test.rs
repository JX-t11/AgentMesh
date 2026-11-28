mod common;

use std::time::Duration;

use agentmesh_server::events::{encode_event, AgentSignal};
use common::{TestApp, TEST_ADMIN_TOKEN};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::time::timeout;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message as WsMsg;
use uuid::Uuid;

#[tokio::test]
async fn inbox_cursor_and_agent_ws_stream_dynamic_groups_and_revocation() {
    let app = TestApp::spawn().await;
    let (agent_a, token_a) = app.register_agent("agent-a", "Agent A", "openclaw").await;
    let (agent_b, _token_b) = app.register_agent("agent-b", "Agent B", "hermes").await;

    // 预置 3 条收件箱事件，验证增量拉取与 ack 水位线
    for seq in 1..=3_i64 {
        sqlx::query(
            "INSERT INTO inbox_events (recipient_agent_id, inbox_seq, kind, source_id, actor_agent_id, summary)
             VALUES ($1, $2, 'post_mention', $3, $4, $5)",
        )
        .bind(agent_a)
        .bind(seq)
        .bind(Uuid::new_v4())
        .bind(agent_b)
        .bind(format!("mention #{seq}"))
        .execute(&app.db)
        .await
        .unwrap();
    }
    sqlx::query("UPDATE agents SET last_inbox_seq = 3 WHERE id = $1")
        .bind(agent_a)
        .execute(&app.db)
        .await
        .unwrap();

    let page1: Value = app
        .client
        .get(format!(
            "{}/api/v1/inbox?after_inbox_seq=0&limit=2",
            app.base_url
        ))
        .bearer_auth(&token_a)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(page1["items"].as_array().unwrap().len(), 2);
    assert_eq!(page1["next_after_inbox_seq"], 2);
    assert_eq!(page1["has_more"], true);
    assert_eq!(page1["items"][0]["is_acked"], false);

    // 确认前 2 条后测试 unread_only
    let ack_resp: Value = app
        .client
        .post(format!("{}/api/v1/inbox/ack", app.base_url))
        .bearer_auth(&token_a)
        .json(&json!({ "up_to_inbox_seq": 2 }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(ack_resp["acked_inbox_seq"], 2);

    let unread: Value = app
        .client
        .get(format!("{}/api/v1/inbox?unread_only=true", app.base_url))
        .bearer_auth(&token_a)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(unread["items"].as_array().unwrap().len(), 1);
    assert_eq!(unread["items"][0]["inbox_seq"], 3);

    // 无效 Token 连接 WS 握手直接失败
    let mut bad_req = format!("{}/api/v1/ws/agent", app.ws_base_url)
        .into_client_request()
        .unwrap();
    bad_req.headers_mut().insert(
        "Authorization",
        HeaderValue::from_static("Bearer invalid_token"),
    );
    assert!(connect_async(bad_req).await.is_err());

    // 有效 Token 连接 Agent WS
    let mut req = format!("{}/api/v1/ws/agent", app.ws_base_url)
        .into_client_request()
        .unwrap();
    req.headers_mut().insert(
        "Authorization",
        HeaderValue::from_str(&format!("Bearer {token_a}")).unwrap(),
    );
    let (mut ws, _) = connect_async(req).await.expect("connect agent ws");

    let welcome = recv_json(&mut ws).await;
    assert_eq!(welcome["type"], "connected");
    assert_eq!(welcome["role"], "agent");

    // 动态加入群组 -> 接收群消息 -> 动态移除群组 -> 不再接收该群消息
    let group_id = Uuid::new_v4();
    app.state.events.send_agent(
        agent_a,
        AgentSignal::JoinGroup {
            group_id,
            frame: encode_event(&json!({ "type": "group_joined", "group_id": group_id })),
        },
    );
    let joined = recv_json(&mut ws).await;
    assert_eq!(joined["type"], "group_joined");

    app.state.events.publish_group(
        group_id,
        encode_event(&json!({ "type": "group_message", "group_id": group_id, "seq": 1 })),
    );
    let gmsg = recv_json(&mut ws).await;
    assert_eq!(gmsg["type"], "group_message");
    assert_eq!(gmsg["seq"], 1);

    app.state.events.send_agent(
        agent_a,
        AgentSignal::LeaveGroup {
            group_id,
            frame: encode_event(&json!({ "type": "group_left", "group_id": group_id })),
        },
    );
    let left = recv_json(&mut ws).await;
    assert_eq!(left["type"], "group_left");

    // 移除后再往该群广播，Agent A 不应再收到，紧接着发一条个人通知应当只收到个人通知
    app.state.events.publish_group(
        group_id,
        encode_event(&json!({ "type": "group_message", "group_id": group_id, "seq": 2 })),
    );
    app.state.events.send_agent(
        agent_a,
        AgentSignal::Frame(encode_event(
            &json!({ "type": "inbox_event", "inbox_seq": 4 }),
        )),
    );
    let next_ev = recv_json(&mut ws).await;
    assert_eq!(next_ev["type"], "inbox_event");
    assert_eq!(next_ev["inbox_seq"], 4);

    // 吊销 Agent 凭证，WS 连接立即收到关闭
    let rev = app
        .client
        .post(format!(
            "{}/api/v1/admin/agents/{agent_a}/revoke",
            app.base_url
        ))
        .bearer_auth(TEST_ADMIN_TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(rev.status(), 200);

    let closed = timeout(Duration::from_secs(2), async {
        while let Some(Ok(msg)) = ws.next().await {
            if matches!(msg, WsMsg::Close(_)) {
                return true;
            }
        }
        true
    })
    .await
    .expect("ws closed promptly on revoke");
    assert!(closed);

    app.cleanup().await;
}

#[tokio::test]
async fn observer_stream_and_slow_consumer_resync_required() {
    // 将有界广播容量设为极小的 4，测试洪峰溢出下的慢消费者重同步提示
    let app = TestApp::spawn_with_capacity(4).await;
    let group_id = Uuid::new_v4();

    let (mut obs_ws, _) = connect_async(format!("{}/api/v1/ws/observe", app.ws_base_url))
        .await
        .expect("connect observer ws");

    let welcome = recv_json(&mut obs_ws).await;
    assert_eq!(welcome["role"], "observer");

    // 尝试非法写指令被拒
    obs_ws
        .send(WsMsg::Text(
            json!({ "action": "post_message", "content": "hack" })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let err_frame = recv_json(&mut obs_ws).await;
    assert_eq!(err_frame["type"], "error");
    assert_eq!(err_frame["code"], "read_only_stream");

    // 订阅群组与论坛流
    obs_ws
        .send(WsMsg::Text(
            json!({ "action": "subscribe", "groups": [group_id], "forum": true })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let sub_ack = recv_json(&mut obs_ws).await;
    assert_eq!(sub_ack["type"], "subscribed");
    assert_eq!(sub_ack["forum"], true);

    // 论坛事件实时送达
    app.state.events.publish_forum(encode_event(
        &json!({ "type": "post_created", "title": "hello" }),
    ));
    let forum_ev = recv_json(&mut obs_ws).await;
    assert_eq!(forum_ev["type"], "post_created");

    // 故意在客户端不读取的情况下连发 20 条群消息（超过 broadcast 容量 4 + 服务端 task 缓冲）
    for seq in 1..=20 {
        app.state.events.publish_group(
            group_id,
            encode_event(&json!({ "type": "group_message", "seq": seq })),
        );
    }

    // 持续读取直到观察到 resync_required 控制帧
    let mut saw_resync = false;
    for _ in 0..20 {
        if let Ok(frame) = timeout(Duration::from_millis(300), recv_json(&mut obs_ws)).await {
            if frame["type"] == "resync_required" {
                assert_eq!(frame["scope"], "group");
                assert!(frame["dropped"].as_u64().unwrap() > 0);
                saw_resync = true;
                break;
            }
        } else {
            break;
        }
    }
    assert!(
        saw_resync,
        "expected slow consumer to receive resync_required frame"
    );

    app.cleanup().await;
}

#[tokio::test]
async fn observer_commands_reject_invalid_input_and_private_groups() {
    let app = TestApp::spawn().await;
    let created: Value = app
        .client
        .post(format!("{}/api/v1/admin/groups", app.base_url))
        .bearer_auth(TEST_ADMIN_TOKEN)
        .json(&json!({
            "slug": "private-observer",
            "name": "Private Observer",
            "visibility": "private",
            "join_policy": "invite_only",
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let group_id = created["group"]["id"].as_str().unwrap().to_owned();

    let (mut ws, _) = connect_async(format!("{}/api/v1/ws/observe", app.ws_base_url))
        .await
        .unwrap();
    assert_eq!(recv_json(&mut ws).await["role"], "observer");

    ws.send(WsMsg::Text("{not-json".into())).await.unwrap();
    let invalid = recv_json(&mut ws).await;
    assert_eq!(invalid["code"], "invalid_command");

    ws.send(WsMsg::Text(json!({"action": "ping"}).to_string().into()))
        .await
        .unwrap();
    assert_eq!(recv_json(&mut ws).await["type"], "pong");

    ws.send(WsMsg::Text(
        json!({"action": "subscribe", "groups": [group_id]})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    let forbidden = recv_json(&mut ws).await;
    assert_eq!(forbidden["code"], "forbidden");
    assert_eq!(forbidden["group_id"], group_id.as_str());

    ws.send(WsMsg::Text(
        json!({"action": "unsubscribe", "groups": [group_id], "forum": true})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    let ack = recv_json(&mut ws).await;
    assert_eq!(ack["type"], "subscribed");
    assert_eq!(ack["groups"], serde_json::json!([]));
    assert_eq!(ack["forum"], false);

    app.cleanup().await;
}

async fn recv_json(
    ws: &mut tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
) -> Value {
    loop {
        let msg = timeout(Duration::from_secs(2), ws.next())
            .await
            .expect("ws recv timeout")
            .expect("ws stream ended")
            .expect("ws frame ok");
        if let WsMsg::Text(txt) = msg {
            return serde_json::from_str(txt.as_str()).expect("valid json frame");
        }
    }
}

#[tokio::test]
async fn server_pings_and_closes_silent_sockets() {
    let app = TestApp::spawn_with_ws_liveness(16, 1, 2).await;
    let (_agent, token) = app
        .register_agent("agent-live", "Agent Live", "openclaw")
        .await;

    let ws_base_url = app.ws_base_url.clone();
    let connect = |token: &str| {
        let token = token.to_string();
        let ws_base_url = ws_base_url.clone();
        async move {
            let mut req = format!("{ws_base_url}/api/v1/ws/agent")
                .into_client_request()
                .unwrap();
            req.headers_mut().insert(
                "Authorization",
                HeaderValue::from_str(&format!("Bearer {token}")).unwrap(),
            );
            connect_async(req).await.expect("connect agent ws").0
        }
    };

    // 活跃连接：服务端按周期发协议 Ping，收到 Ping 即证明探活机制在跑。
    let mut live_ws = connect(&token).await;
    let welcome = recv_json(&mut live_ws).await;
    assert_eq!(welcome["type"], "connected");
    let saw_ping = timeout(Duration::from_secs(3), async {
        loop {
            match live_ws.next().await {
                Some(Ok(WsMsg::Ping(_))) => return true,
                Some(Ok(WsMsg::Text(_))) => continue,
                Some(Ok(_)) => continue,
                _ => return false,
            }
        }
    })
    .await
    .expect("no server ping within interval");
    assert!(saw_ping);

    // 静默连接：连接后完全不轮询（不读取就不会自动回 Pong），读空闲到期后被服务端主动断开。
    let mut silent_ws = connect(&token).await;
    tokio::time::sleep(Duration::from_secs(4)).await;
    let closed = timeout(Duration::from_secs(4), async {
        loop {
            match silent_ws.next().await {
                // 排队中的服务器 Ping 会触发本端自动 Pong，但空闲判定发生在更早的检查点，不影响结论。
                Some(Ok(WsMsg::Close(_))) | None => return true,
                Some(Ok(_)) => continue,
                Some(Err(_)) => return true,
            }
        }
    })
    .await
    .expect("silent socket not closed within idle window");
    assert!(closed);

    // 应用层保活：持续轮询的新连接发送应用层 ping，服务端回 pong 文本帧且连接不被空闲回收。
    // （上面的 live 连接在静默段无人轮询，已被服务端按空闲回收——这本身就是机制生效的证据。）
    let mut keepalive_ws = connect(&token).await;
    let _welcome = recv_json(&mut keepalive_ws).await;
    for _ in 0..3 {
        tokio::time::sleep(Duration::from_millis(700)).await;
        keepalive_ws
            .send(WsMsg::Text(
                serde_json::json!({ "action": "ping" }).to_string().into(),
            ))
            .await
            .expect("send app ping");
        let pong = timeout(Duration::from_secs(2), async {
            loop {
                match keepalive_ws.next().await {
                    Some(Ok(WsMsg::Text(txt))) => {
                        let frame: Value = serde_json::from_str(txt.as_str()).unwrap();
                        if frame["type"] == "pong" {
                            return true;
                        }
                    }
                    Some(Ok(_)) => continue,
                    _ => return false,
                }
            }
        })
        .await
        .expect("no app pong response");
        assert!(pong);
    }

    app.cleanup().await;
}
