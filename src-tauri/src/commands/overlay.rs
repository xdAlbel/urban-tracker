use crate::services::settings::{InteractionMode, OVERLAY_IDS};
use crate::services::window_tracker::{self, OverlayCompatStatus};
use crate::state::AppState;
use serde_json::{json, Value};
use tauri::{
    window::Color, AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_store::StoreExt;

fn overlay_url(id: &str) -> WebviewUrl {
    WebviewUrl::App(format!("index.html?overlay={id}").into())
}

fn overlay_native_hwnd(window: &tauri::WebviewWindow) -> isize {
    #[cfg(windows)]
    {
        window.hwnd().map(|h| h.0 as isize).unwrap_or(0)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        0
    }
}

/// Place overlay with SetWindowPos only — never Tauri set_size/set_position
/// (those panic on transition rects that overflow u32).
fn place_overlay_window(window: &tauri::WebviewWindow, show: bool) {
    let hwnd = overlay_native_hwnd(window);
    if hwnd == 0 {
        if show {
            let _ = window.show();
        } else {
            let _ = window.hide();
        }
        return;
    }
    if show {
        if !window_tracker::fit_overlay_to_primary_monitor(hwnd) {
            // Safe fallback: show without resizing through Tauri.
            let _ = window.show();
            window_tracker::place_overlay_hwnd(hwnd, 0, 0, 1280, 720, true);
        }
        let _ = window.set_always_on_top(true);
    } else {
        window_tracker::hide_overlay_hwnd(hwnd);
        let _ = window.hide();
    }
}

fn sync_overlay_styles(window: &tauri::WebviewWindow, mode: &InteractionMode) {
    let hwnd = overlay_native_hwnd(window);
    if hwnd != 0 {
        let click_through = matches!(mode, InteractionMode::ClickThrough);
        window_tracker::apply_overlay_ex_styles(hwnd, click_through);
    }
    let ignore = matches!(mode, InteractionMode::ClickThrough);
    let _ = window.set_ignore_cursor_events(ignore);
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
pub async fn overlay_compat(state: State<'_, AppState>) -> Result<OverlayCompatStatus, String> {
    let install_path = {
        let settings = state.settings.lock().await;
        settings.league_install_path.clone()
    };
    Ok(window_tracker::overlay_compat_status(&install_path))
}

#[tauri::command]
pub async fn show_overlay(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    pin: Option<bool>,
) -> Result<Value, String> {
    if !OVERLAY_IDS.contains(&id.as_str()) {
        return Err(format!("unknown overlay id: {id}"));
    }

    let pinned = pin.unwrap_or(false);
    let (mode, install_path) = {
        let settings = state.settings.lock().await;
        let mode = settings
            .overlays
            .get(&id)
            .map(|o| o.interaction_mode.clone())
            .unwrap_or_default();
        (mode, settings.league_install_path.clone())
    };

    let compat = window_tracker::overlay_compat_status(&install_path);
    let note = compat.message.clone();

    let window = if let Some(existing) = app.get_webview_window(&id) {
        place_overlay_window(&existing, true);
        existing
    } else {
        let window = WebviewWindowBuilder::new(&app, &id, overlay_url(&id))
            .title(format!("Overlay - {id}"))
            .decorations(false)
            // shadow(true) draws a 1px white border + Win11 rounded corners — visible on dim.
            .shadow(false)
            .transparent(true)
            .background_color(Color(0, 0, 0, 0))
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false)
            .visible(false)
            .inner_size(1280.0, 720.0)
            .build()
            .map_err(|e| format!("create overlay: {e}"))?;

        place_overlay_window(&window, true);
        window
    };

    let hwnd = overlay_native_hwnd(&window);
    // Existing overlays may have been created with default shadow/border — strip it.
    let _ = window.set_shadow(false);
    let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
    window_tracker::set_overlay_hwnd(hwnd);
    window_tracker::set_overlay_desired(true, pinned);
    sync_overlay_styles(&window, &mode);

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
pub async fn hide_overlay(app: AppHandle, id: String) -> Result<Value, String> {
    window_tracker::set_overlay_desired(false, false);
    if let Some(window) = app.get_webview_window(&id) {
        place_overlay_window(&window, false);
    }
    window_tracker::set_overlay_hwnd(0);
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
        sync_overlay_styles(&window, &mode);
        let pinned = matches!(mode, InteractionMode::Interactive);
        window_tracker::set_overlay_desired(true, pinned);

        if pinned {
            // Raise League above Discord/Chrome/etc., then keep overlay on top
            // without stealing activation so widgets stay editable over the game.
            let _ = window_tracker::focus_league_client();
            let hwnd = overlay_native_hwnd(&window);
            if hwnd != 0 {
                window_tracker::raise_overlay_topmost(hwnd);
            }
        }
    }

    Ok(json!({ "id": id, "interactionMode": mode }))
}
