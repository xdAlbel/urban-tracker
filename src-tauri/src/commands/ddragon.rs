use crate::services::ddragon;
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::State;

#[tauri::command]
pub async fn ddragon_refresh(state: State<'_, AppState>) -> Result<Value, String> {
    let version = ddragon::fetch_latest_version(&state.http).await?;
    {
        let mut v = state.ddragon_version.lock().await;
        *v = Some(version.clone());
    }
    Ok(json!({
        "version": version,
        "cdnBase": ddragon::cdn_base(&version),
    }))
}

#[tauri::command]
pub async fn ddragon_version(state: State<'_, AppState>) -> Result<Value, String> {
    let version = state.ddragon_version.lock().await.clone();
    match version {
        Some(v) => Ok(json!({
            "version": v,
            "cdnBase": ddragon::cdn_base(&v),
        })),
        None => {
            let v = ddragon::fetch_latest_version(&state.http).await?;
            {
                let mut slot = state.ddragon_version.lock().await;
                *slot = Some(v.clone());
            }
            Ok(json!({
                "version": v,
                "cdnBase": ddragon::cdn_base(&v),
            }))
        }
    }
}

#[tauri::command]
pub async fn ddragon_champions(state: State<'_, AppState>) -> Result<Value, String> {
    let version = {
        let v = state.ddragon_version.lock().await.clone();
        match v {
            Some(v) => v,
            None => {
                let fetched = ddragon::fetch_latest_version(&state.http).await?;
                *state.ddragon_version.lock().await = Some(fetched.clone());
                fetched
            }
        }
    };
    ddragon::fetch_champion_list(&state.http, &version).await
}
