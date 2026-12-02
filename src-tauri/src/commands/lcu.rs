use crate::services::lcu_client::{
    self, apply_rune_page, apply_summoner_spells, push_item_set_stub, push_rune_page_stub,
};
use crate::services::lockfile;
use crate::state::AppState;
use serde_json::Value;
use tauri::State;

async fn lcu_creds_async(state: &State<'_, AppState>) -> Result<lockfile::LcuCredentials, String> {
    let lcu = state.lcu.lock().await;
    Ok(lockfile::LcuCredentials {
        port: lcu.port.ok_or_else(|| "LCU not connected".to_string())?,
        password: lcu
            .password
            .clone()
            .ok_or_else(|| "LCU not connected".to_string())?,
        protocol: "https".into(),
        pid: 0,
    })
}

#[tauri::command]
pub async fn lcu_connect(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let install_path = {
        let settings = state.settings.lock().await;
        settings.league_install_path.clone()
    };

    let creds = lockfile::discover_credentials(&install_path)?;
    lcu_client::refresh_session(&state, &creds).await?;
    lcu_client::spawn_websocket(app, state.inner().clone(), creds.clone());

    let lcu = state.lcu.lock().await;
    Ok(lcu_client::status_json(&lcu))
}

#[tauri::command]
pub async fn lcu_status(state: State<'_, AppState>) -> Result<Value, String> {
    let lcu = state.lcu.lock().await;
    Ok(lcu_client::status_json(&lcu))
}

#[tauri::command]
pub async fn lcu_champ_select(state: State<'_, AppState>) -> Result<Value, String> {
    let lcu = state.lcu.lock().await;
    Ok(lcu.champ_select.clone().unwrap_or(Value::Null))
}

#[tauri::command]
pub async fn lcu_current_runes(state: State<'_, AppState>) -> Result<Value, String> {
    let lcu = state.lcu.lock().await;
    Ok(lcu.current_runes.clone().unwrap_or(Value::Null))
}

/// Apply (upsert) a rune page and set it current.
#[tauri::command]
pub async fn lcu_apply_rune_page(state: State<'_, AppState>, page: Value) -> Result<Value, String> {
    let creds = lcu_creds_async(&state).await?;
    apply_rune_page(&state.http, &creds, &page).await
}

/// Legacy alias — same as lcu_apply_rune_page.
#[tauri::command]
pub async fn lcu_push_rune_page(state: State<'_, AppState>, page: Value) -> Result<Value, String> {
    let creds = lcu_creds_async(&state).await?;
    push_rune_page_stub(&state.http, &creds, &page).await
}

#[tauri::command]
pub async fn lcu_apply_summoner_spells(
    state: State<'_, AppState>,
    spell1_id: i64,
    spell2_id: i64,
) -> Result<Value, String> {
    let creds = lcu_creds_async(&state).await?;
    apply_summoner_spells(&state.http, &creds, spell1_id, spell2_id).await
}

/// Stub command — item set push UX deferred.
#[tauri::command]
pub async fn lcu_push_item_set(
    state: State<'_, AppState>,
    item_set: Value,
) -> Result<Value, String> {
    let creds = lcu_creds_async(&state).await?;
    push_item_set_stub(&state.http, &creds, &item_set).await
}
