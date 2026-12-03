use crate::state::AppState;
use serde_json::{json, Value};
use tauri::State;

#[tauri::command]
pub async fn live_snapshot(state: State<'_, AppState>) -> Result<Value, String> {
    let live = state.live.lock().await;
    Ok(json!({
        "polling": live.polling,
        "inGame": live.in_game,
        "data": live.snapshot,
    }))
}
