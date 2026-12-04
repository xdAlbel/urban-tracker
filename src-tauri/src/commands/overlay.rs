use crate::services::native_overlay::{self, OverlayHudPayload};
use crate::services::settings::{InteractionMode, OverlaySettings, OVERLAY_IDS};
use crate::services::window_tracker::{self, OverlayCompatStatus};
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::{AppHandle, State};
use tauri_plugin_store::StoreExt;

#[tauri::command]
pub async fn overlay_compat(state: State<'_, AppState>) -> Result<OverlayCompatStatus, String> {
    let install_path = {
        let settings = state.settings.lock().await;
        settings.league_install_path.clone()
    };
    Ok(window_tracker::overlay_compat_status(&install_path))
}

#[tauri::command]
pub async fn show_overlay(
    state: State<'_, AppState>,
    id: String,
    pin: Option<bool>,
) -> Result<Value, String> {
    if !OVERLAY_IDS.contains(&id.as_str()) {
        return Err(format!("unknown overlay id: {id}"));
    }

    let pinned = pin.unwrap_or(false);
    let (overlay_cfg, install_path) = {
        let settings = state.settings.lock().await;
        let cfg = settings.overlays.get(&id).cloned().unwrap_or_default();
        (cfg, settings.league_install_path.clone())
    };

    let compat = window_tracker::overlay_compat_status(&install_path);
    let note = compat.message.clone();

    let anchor = window_tracker::current_anchor_rect();
    native_overlay::show(overlay_cfg, anchor);
    window_tracker::set_overlay_desired(true, pinned);

    Ok(json!({
        "id": id,
        "shown": true,
        "pinned": pinned,
        "windowMode": compat.window_mode,
        "compatible": compat.compatible,
        "note": note,
    }))
}

#[tauri::command]
pub async fn hide_overlay(id: String) -> Result<Value, String> {
    window_tracker::set_overlay_desired(false, false);
    native_overlay::hide();
    Ok(json!({ "id": id, "shown": false }))
}

#[tauri::command]
pub async fn set_overlay_interaction(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    mode: InteractionMode,
) -> Result<Value, String> {
    if !OVERLAY_IDS.contains(&id.as_str()) {
        return Err(format!("unknown overlay id: {id}"));
    }

    let overlay_cfg = {
        let mut settings = state.settings.lock().await;
        let entry = settings.overlays.entry(id.clone()).or_default();
        entry.interaction_mode = mode.clone();
        entry.clone()
    };

    let snapshot = state.settings.lock().await.clone();
    let store = app.store("settings.json").map_err(|e| e.to_string())?;
    store.set(
        "settings",
        serde_json::to_value(&snapshot).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())?;

    let pinned = matches!(mode, InteractionMode::Interactive);
    if pinned {
        let _ = window_tracker::focus_league_client();
    }
    native_overlay::set_interaction_mode(mode.clone());
    native_overlay::update_settings(overlay_cfg);
    window_tracker::set_overlay_desired(true, pinned);

    Ok(json!({ "id": id, "interactionMode": mode }))
}

#[tauri::command]
pub async fn update_overlay_hud(payload: OverlayHudPayload) -> Result<(), String> {
    native_overlay::update_hud(payload);
    Ok(())
}

#[tauri::command]
pub async fn update_overlay_settings(settings: OverlaySettings) -> Result<(), String> {
    native_overlay::update_settings(settings);
    Ok(())
}
