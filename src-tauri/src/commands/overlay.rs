use crate::services::settings::{InteractionMode, OVERLAY_IDS};
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_store::StoreExt;

fn overlay_url(id: &str) -> WebviewUrl {
    WebviewUrl::App(format!("index.html?overlay={id}").into())
}

fn fit_to_primary_monitor(window: &tauri::WebviewWindow) -> Result<(), String> {
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or(window.primary_monitor().map_err(|e| e.to_string())?);
    let Some(monitor) = monitor else {
        return Ok(());
    };
    let size = monitor.size();
    let pos = monitor.position();
    window
        .set_position(PhysicalPosition::new(pos.x, pos.y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(PhysicalSize::new(size.width, size.height))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn list_overlays(state: State<'_, AppState>) -> Result<Value, String> {
    let settings = state.settings.lock().await;
    let list: Vec<Value> = OVERLAY_IDS
        .iter()
        .map(|id| {
            let cfg = settings.overlays.get(*id);
            json!({
                "id": id,
                "enabled": cfg.map(|c| c.enabled).unwrap_or(false),
                "interactionMode": cfg.map(|c| &c.interaction_mode).unwrap_or(&InteractionMode::ClickThrough),
                "open": false,
            })
        })
        .collect();
    Ok(json!(list))
}

#[tauri::command]
pub async fn show_overlay(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Value, String> {
    if !OVERLAY_IDS.contains(&id.as_str()) {
        return Err(format!("unknown overlay id: {id}"));
    }

    let mode = {
        let settings = state.settings.lock().await;
        settings
            .overlays
            .get(&id)
            .map(|o| o.interaction_mode.clone())
            .unwrap_or_default()
    };

    if let Some(existing) = app.get_webview_window(&id) {
        fit_to_primary_monitor(&existing)?;
        existing.show().map_err(|e| e.to_string())?;
        apply_interaction(&existing, &mode)?;
        return Ok(json!({ "id": id, "shown": true }));
    }

    let window = WebviewWindowBuilder::new(&app, &id, overlay_url(&id))
        .title(format!("Overlay — {id}"))
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(false)
        .inner_size(1280.0, 720.0)
        .build()
        .map_err(|e| format!("create overlay: {e}"))?;

    fit_to_primary_monitor(&window)?;
    window.show().map_err(|e| e.to_string())?;
    apply_interaction(&window, &mode)?;
    Ok(json!({ "id": id, "shown": true, "created": true }))
}

#[tauri::command]
pub async fn hide_overlay(app: AppHandle, id: String) -> Result<Value, String> {
    if let Some(window) = app.get_webview_window(&id) {
        window.hide().map_err(|e| e.to_string())?;
    }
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

    {
        let mut settings = state.settings.lock().await;
        let entry = settings.overlays.entry(id.clone()).or_default();
        entry.interaction_mode = mode.clone();
    }

    let snapshot = state.settings.lock().await.clone();
    let store = app.store("settings.json").map_err(|e| e.to_string())?;
    store.set(
        "settings",
        serde_json::to_value(&snapshot).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())?;

    if let Some(window) = app.get_webview_window(&id) {
        apply_interaction(&window, &mode)?;
    }

    Ok(json!({ "id": id, "interactionMode": mode }))
}

fn apply_interaction(window: &tauri::WebviewWindow, mode: &InteractionMode) -> Result<(), String> {
    let ignore = matches!(mode, InteractionMode::ClickThrough);
    window
        .set_ignore_cursor_events(ignore)
        .map_err(|e| e.to_string())
}
