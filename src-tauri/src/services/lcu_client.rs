use crate::services::lockfile::LcuCredentials;
use crate::state::AppState;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use futures_util::{SinkExt, StreamExt};
use http::header::{HeaderValue, AUTHORIZATION};
use native_tls::TlsConnector;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio_tungstenite::{
    connect_async_tls_with_config, tungstenite::client::IntoClientRequest, Connector,
};

pub fn auth_header(password: &str) -> String {
    let token = B64.encode(format!("riot:{password}"));
    format!("Basic {token}")
}

pub async fn get_json(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    path: &str,
) -> Result<Value, String> {
    let url = format!(
        "{}://127.0.0.1:{}{}",
        if creds.protocol.is_empty() {
            "https"
        } else {
            &creds.protocol
        },
        creds.port,
        path
    );

    let res = http
        .get(&url)
        .header(AUTHORIZATION.as_str(), auth_header(&creds.password))
        .send()
        .await
        .map_err(|e| format!("LCU GET {path}: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("LCU GET {path}: HTTP {}", res.status()));
    }

    res.json::<Value>()
        .await
        .map_err(|e| format!("LCU parse {path}: {e}"))
}

pub async fn get_text(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    path: &str,
) -> Result<String, String> {
    let url = format!(
        "{}://127.0.0.1:{}{}",
        if creds.protocol.is_empty() {
            "https"
        } else {
            &creds.protocol
        },
        creds.port,
        path
    );

    let res = http
        .get(&url)
        .header(AUTHORIZATION.as_str(), auth_header(&creds.password))
        .send()
        .await
        .map_err(|e| format!("LCU GET {path}: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("LCU GET {path}: HTTP {}", res.status()));
    }

    res.text()
        .await
        .map_err(|e| format!("LCU text {path}: {e}"))
}

fn lcu_url(creds: &LcuCredentials, path: &str) -> String {
    format!(
        "{}://127.0.0.1:{}{}",
        if creds.protocol.is_empty() {
            "https"
        } else {
            &creds.protocol
        },
        creds.port,
        path
    )
}

fn parse_lcu_body(
    method: &str,
    path: &str,
    status: reqwest::StatusCode,
    text: String,
) -> Result<Value, String> {
    if !status.is_success() {
        return Err(format!("LCU {method} {path}: HTTP {status} — {text}"));
    }
    if text.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| format!("LCU {method} parse {path}: {e}"))
}

pub async fn put_json(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    path: &str,
    body: &Value,
) -> Result<Value, String> {
    let res = http
        .put(lcu_url(creds, path))
        .header(AUTHORIZATION.as_str(), auth_header(&creds.password))
        .json(body)
        .send()
        .await
        .map_err(|e| format!("LCU PUT {path}: {e}"))?;

    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    parse_lcu_body("PUT", path, status, text)
}

pub async fn post_json(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    path: &str,
    body: &Value,
) -> Result<Value, String> {
    let res = http
        .post(lcu_url(creds, path))
        .header(AUTHORIZATION.as_str(), auth_header(&creds.password))
        .json(body)
        .send()
        .await
        .map_err(|e| format!("LCU POST {path}: {e}"))?;

    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    parse_lcu_body("POST", path, status, text)
}

pub async fn patch_json(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    path: &str,
    body: &Value,
) -> Result<Value, String> {
    let res = http
        .patch(lcu_url(creds, path))
        .header(AUTHORIZATION.as_str(), auth_header(&creds.password))
        .json(body)
        .send()
        .await
        .map_err(|e| format!("LCU PATCH {path}: {e}"))?;

    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    parse_lcu_body("PATCH", path, status, text)
}

pub async fn delete_json(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    path: &str,
) -> Result<Value, String> {
    let res = http
        .delete(lcu_url(creds, path))
        .header(AUTHORIZATION.as_str(), auth_header(&creds.password))
        .send()
        .await
        .map_err(|e| format!("LCU DELETE {path}: {e}"))?;

    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    parse_lcu_body("DELETE", path, status, text)
}

fn is_urban_rune_page_name(name: &str) -> bool {
    let n = name.trim();
    n == "Urban Stats" || n.starts_with("Urban - ") || n.starts_with("Urban — ")
}

fn page_is_editable(page: &Value) -> bool {
    page.get("isEditable").and_then(|v| v.as_bool()) != Some(false)
}

/// Apply a rune page as current.
/// Prefer updating an existing Urban page, else create one; only if no slot
/// remains, replace the current editable page.
pub async fn apply_rune_page(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    page: &Value,
) -> Result<Value, String> {
    let requested_name = page
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Urban Stats");
    let page_name = if is_urban_rune_page_name(requested_name) {
        requested_name.to_string()
    } else {
        format!("Urban - {requested_name}")
    };

    let mut body = page.clone();
    if let Some(obj) = body.as_object_mut() {
        obj.insert("name".into(), json!(page_name));
        obj.insert("current".into(), json!(true));
    }

    let pages = get_json(http, creds, "/lol-perks/v1/pages").await?;
    let pages_arr = pages.as_array().cloned().unwrap_or_default();

    // 1) Exact Urban page name for this champ.
    let exact_id = pages_arr.iter().find_map(|p| {
        if !page_is_editable(p) {
            return None;
        }
        let name = p.get("name").and_then(|v| v.as_str()).unwrap_or("");
        if name == page_name {
            p.get("id").and_then(|v| v.as_i64())
        } else {
            None
        }
    });

    // 2) Any other Urban-managed page we can safely overwrite.
    let any_urban_id = pages_arr.iter().find_map(|p| {
        if !page_is_editable(p) {
            return None;
        }
        let name = p.get("name").and_then(|v| v.as_str()).unwrap_or("");
        if is_urban_rune_page_name(name) {
            p.get("id").and_then(|v| v.as_i64())
        } else {
            None
        }
    });

    if let Some(id) = exact_id.or(any_urban_id) {
        return put_json(http, creds, &format!("/lol-perks/v1/pages/{id}"), &body).await;
    }

    let owned = get_json(http, creds, "/lol-perks/v1/inventory")
        .await
        .ok()
        .and_then(|v| v.get("ownedPageCount").and_then(|x| x.as_i64()))
        .unwrap_or(2);
    let editable_count = pages_arr.iter().filter(|p| page_is_editable(p)).count() as i64;

    // 3) Free slot — create a new Urban page.
    if editable_count < owned {
        return post_json(http, creds, "/lol-perks/v1/pages", &body).await;
    }

    // 4) Last resort — replace current editable page.
    let current = get_json(http, creds, "/lol-perks/v1/currentpage").await?;
    let current_id = current.get("id").and_then(|v| v.as_i64());
    if let Some(id) = current_id.filter(|_| page_is_editable(&current)) {
        let _ = delete_json(http, creds, &format!("/lol-perks/v1/pages/{id}")).await;
        return post_json(http, creds, "/lol-perks/v1/pages", &body).await;
    }

    Err("No editable rune page slot available".into())
}

/// Stub: push a rune page via LCU (legacy). Prefer apply_rune_page.
pub async fn push_rune_page_stub(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    page: &Value,
) -> Result<Value, String> {
    apply_rune_page(http, creds, page).await
}

/// Set summoner spells in active champ select.
pub async fn apply_summoner_spells(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    spell1_id: i64,
    spell2_id: i64,
) -> Result<Value, String> {
    let body = json!({ "spell1Id": spell1_id, "spell2Id": spell2_id });
    patch_json(
        http,
        creds,
        "/lol-champ-select/v1/session/my-selection",
        &body,
    )
    .await
}

/// Stub: push an item set via LCU. Full UX deferred.
pub async fn push_item_set_stub(
    http: &reqwest::Client,
    creds: &LcuCredentials,
    item_set: &Value,
) -> Result<Value, String> {
    put_json(http, creds, "/lol-item-sets/v1/item-sets/0/sets", item_set).await
}

fn parse_phase_value(value: &Value) -> String {
    if let Some(s) = value.as_str() {
        return s.trim_matches('"').to_string();
    }
    value
        .get("phase")
        .and_then(|v| v.as_str())
        .unwrap_or("None")
        .to_string()
}

fn lobby_member_count(lobby: &Value) -> u32 {
    lobby
        .get("members")
        .and_then(|m| m.as_array())
        .map(|a| a.len() as u32)
        .or_else(|| {
            lobby
                .pointer("/gameConfig/customTeam100")
                .and_then(|v| v.as_array())
                .map(|a| a.len() as u32)
        })
        .unwrap_or(0)
}

fn merge_summoner_value(prev: Option<&Value>, next: &Value) -> Value {
    let mut out = prev.cloned().unwrap_or_else(|| json!({}));
    if let Some(obj) = next.as_object() {
        for (k, v) in obj {
            let keep = match v {
                Value::Null => false,
                Value::String(s) => !s.is_empty(),
                _ => true,
            };
            if keep {
                out[k] = v.clone();
            }
        }
    }
    out
}

fn region_from_locale(value: &Value) -> Option<String> {
    for key in ["webRegion", "region", "regionCode"] {
        if let Some(raw) = value.get(key).and_then(|v| v.as_str()) {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

pub async fn refresh_session(state: &AppState, creds: &LcuCredentials) -> Result<(), String> {
    let summoner = get_json(&state.http, creds, "/lol-summoner/v1/current-summoner")
        .await
        .ok();

    let champ_select = get_json(&state.http, creds, "/lol-champ-select/v1/session")
        .await
        .ok();

    let runes = get_json(&state.http, creds, "/lol-perks/v1/currentpage")
        .await
        .ok();

    let phase = match get_text(&state.http, creds, "/lol-gameflow/v1/gameflow-phase").await {
        Ok(raw) => raw.trim().trim_matches('"').to_string(),
        Err(_) => "None".into(),
    };

    let lobby = get_json(&state.http, creds, "/lol-lobby/v2/lobby")
        .await
        .ok();
    let member_count = lobby.as_ref().map(lobby_member_count).unwrap_or(0);

    let platform_region = get_json(&state.http, creds, "/riotclient/region-locale")
        .await
        .ok()
        .as_ref()
        .and_then(region_from_locale);

    let mut lcu = state.lcu.lock().await;
    lcu.connected = true;
    lcu.port = Some(creds.port);
    lcu.password = Some(creds.password.clone());
    if let Some(s) = summoner {
        lcu.summoner = Some(merge_summoner_value(lcu.summoner.as_ref(), &s));
    }
    lcu.champ_select = champ_select;
    lcu.current_runes = runes;
    lcu.gameflow_phase = phase;
    lcu.lobby = lobby;
    lcu.lobby_member_count = member_count;
    if let Some(region) = platform_region {
        lcu.platform_region = Some(region);
    }
    Ok(())
}

pub fn status_json(lcu: &crate::state::LcuRuntime) -> Value {
    json!({
        "connected": lcu.connected,
        "port": lcu.port,
        "wsRunning": lcu.ws_running,
        "summoner": lcu.summoner,
        "champSelect": lcu.champ_select,
        "currentRunes": lcu.current_runes,
        "phase": lcu.gameflow_phase,
        "lobby": lcu.lobby,
        "lobbyMemberCount": lcu.lobby_member_count,
        "platformRegion": lcu.platform_region,
    })
}

pub fn spawn_websocket(app: AppHandle, state: AppState, creds: LcuCredentials) {
    tauri::async_runtime::spawn(async move {
        {
            let mut lcu = state.lcu.lock().await;
            if lcu.ws_running {
                return;
            }
            lcu.ws_running = true;
        }

        if let Err(e) = run_websocket(app.clone(), state.clone(), creds).await {
            let _ = app.emit("lcu-error", json!({ "message": e }));
        }

        let mut lcu = state.lcu.lock().await;
        lcu.ws_running = false;
        lcu.connected = false;
        lcu.gameflow_phase = "None".into();
        lcu.lobby = None;
        lcu.lobby_member_count = 0;
        let _ = app.emit(
            "lcu-status",
            json!({ "connected": false, "phase": "None", "lobbyMemberCount": 0 }),
        );
    });
}

async fn run_websocket(
    app: AppHandle,
    state: AppState,
    creds: LcuCredentials,
) -> Result<(), String> {
    let url = format!("wss://127.0.0.1:{}/", creds.port);
    let mut request = url
        .into_client_request()
        .map_err(|e| format!("WS request: {e}"))?;
    request.headers_mut().insert(
        AUTHORIZATION,
        HeaderValue::from_str(&auth_header(&creds.password))
            .map_err(|e| format!("WS auth header: {e}"))?,
    );

    let tls = TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .map_err(|e| format!("TLS: {e}"))?;
    let connector = Connector::NativeTls(tls);

    let (ws, _) = connect_async_tls_with_config(request, None, false, Some(connector))
        .await
        .map_err(|e| format!("WS connect: {e}"))?;

    let (mut write, mut read) = ws.split();

    let subscribe = json!([5, "OnJsonApiEvent"]);
    write
        .send(tokio_tungstenite::tungstenite::Message::Text(
            subscribe.to_string().into(),
        ))
        .await
        .map_err(|e| format!("WS subscribe: {e}"))?;

    {
        let lcu = state.lcu.lock().await;
        let _ = app.emit("lcu-status", status_json(&lcu));
        let _ = app.emit(
            "lcu-phase",
            json!({ "phase": lcu.gameflow_phase, "lobbyMemberCount": lcu.lobby_member_count }),
        );
        if let Some(lobby) = &lcu.lobby {
            let _ = app.emit(
                "lcu-lobby",
                json!({ "lobby": lobby, "lobbyMemberCount": lcu.lobby_member_count }),
            );
        }
    }

    while let Some(msg) = read.next().await {
        let msg = msg.map_err(|e| format!("WS read: {e}"))?;
        let text = match msg {
            tokio_tungstenite::tungstenite::Message::Text(t) => t.to_string(),
            tokio_tungstenite::tungstenite::Message::Ping(p) => {
                let _ = write
                    .send(tokio_tungstenite::tungstenite::Message::Pong(p))
                    .await;
                continue;
            }
            tokio_tungstenite::tungstenite::Message::Close(_) => break,
            _ => continue,
        };

        if text.is_empty() {
            continue;
        }

        let Ok(payload) = serde_json::from_str::<Value>(&text) else {
            continue;
        };

        let data = payload.get(2).cloned().unwrap_or(Value::Null);
        let uri = data
            .get("uri")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string();
        let event_type = data
            .get("eventType")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let event_data = data.get("data").cloned().unwrap_or(Value::Null);

        if uri.contains("/lol-champ-select/v1/session") {
            {
                let mut lcu = state.lcu.lock().await;
                if event_type == "Delete" {
                    lcu.champ_select = None;
                } else {
                    lcu.champ_select = Some(event_data.clone());
                }
            }
            let _ = app.emit("lcu-champ-select", event_data);
        } else if uri.contains("/lol-summoner/v1/current-summoner") {
            if event_type != "Delete" && event_data.is_object() {
                let merged = {
                    let mut lcu = state.lcu.lock().await;
                    let merged = merge_summoner_value(lcu.summoner.as_ref(), &event_data);
                    lcu.summoner = Some(merged.clone());
                    merged
                };
                let _ = app.emit("lcu-summoner", merged);
            }
        } else if uri.contains("/lol-perks/v1/currentpage") {
            {
                let mut lcu = state.lcu.lock().await;
                lcu.current_runes = Some(event_data.clone());
            }
            let _ = app.emit("lcu-runes", event_data);
        } else if uri.contains("/lol-gameflow/v1/gameflow-phase") {
            let phase = parse_phase_value(&event_data);
            let member_count = {
                let mut lcu = state.lcu.lock().await;
                lcu.gameflow_phase = phase.clone();
                lcu.lobby_member_count
            };
            let _ = app.emit(
                "lcu-phase",
                json!({ "phase": phase, "lobbyMemberCount": member_count }),
            );
        } else if uri.contains("/lol-gameflow/v1/session") {
            let phase = event_data
                .get("phase")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            if let Some(phase) = phase {
                let member_count = {
                    let mut lcu = state.lcu.lock().await;
                    lcu.gameflow_phase = phase.clone();
                    lcu.lobby_member_count
                };
                let _ = app.emit(
                    "lcu-phase",
                    json!({ "phase": phase, "lobbyMemberCount": member_count }),
                );
            }
            let _ = app.emit("lcu-gameflow", json!({ "uri": uri, "data": event_data }));
        } else if uri.contains("/lol-lobby/v2/lobby") {
            if event_type == "Delete" || event_data.is_null() {
                {
                    let mut lcu = state.lcu.lock().await;
                    lcu.lobby = None;
                    lcu.lobby_member_count = 0;
                }
                let _ = app.emit("lcu-lobby", json!({ "lobby": null, "lobbyMemberCount": 0 }));
            } else {
                let count = lobby_member_count(&event_data);
                {
                    let mut lcu = state.lcu.lock().await;
                    lcu.lobby = Some(event_data.clone());
                    lcu.lobby_member_count = count;
                }
                let _ = app.emit(
                    "lcu-lobby",
                    json!({ "lobby": event_data, "lobbyMemberCount": count }),
                );
            }
        }
    }

    Ok(())
}
