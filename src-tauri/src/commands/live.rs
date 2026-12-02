use crate::services::live_client;
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::State;

#[tauri::command]
pub async fn live_start(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    live_client::spawn_poller(app, state.inner().clone());
    Ok(json!({ "polling": true }))
}

#[tauri::command]
pub async fn live_stop(state: State<'_, AppState>) -> Result<Value, String> {
    live_client::stop_poller(&state).await;
    Ok(json!({ "polling": false }))
}

#[tauri::command]
pub async fn live_snapshot(state: State<'_, AppState>) -> Result<Value, String> {
    let live = state.live.lock().await;
    Ok(json!({
        "polling": live.polling,
        "inGame": live.in_game,
        "data": live.snapshot,
    }))
}

#[tauri::command]
pub async fn live_fetch_once(state: State<'_, AppState>) -> Result<Value, String> {
    let data = live_client::fetch_all_game_data(&state.http).await?;
    {
        let mut live = state.live.lock().await;
        live.in_game = true;
        live.snapshot = Some(data.clone());
    }
    Ok(data)
}
