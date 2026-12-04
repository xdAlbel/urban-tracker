mod commands;
mod services;
mod state;

use commands::ddragon::{ddragon_champions, ddragon_version};
use commands::lcu::{
    lcu_apply_rune_page, lcu_apply_summoner_spells, lcu_connect, lcu_status,
};
use commands::live::live_snapshot;
use commands::overlay::{
    hide_overlay, overlay_compat, set_overlay_interaction, show_overlay, update_overlay_hud,
    update_overlay_settings,
};
use commands::settings::{get_settings, load_settings_from_store, save_settings};
use state::AppState;
use tauri::{Manager, WindowEvent};

#[cfg(windows)]
fn apply_webview_low_memory(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        };
        use windows_core::Interface;

        if let Ok(core) = wv.controller().CoreWebView2() {
            if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                let _ = core19
                    .SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                        services::native_overlay::shutdown();
                        let app = window.app_handle();
                        for (label, w) in app.webview_windows() {
                            if label != "main" {
                                let _ = w.destroy();
                            }
                        }
                        if matches!(event, WindowEvent::Destroyed) {
                            app.exit(0);
                        }
                    }
                    _ => {}
                }
            }
        })
        .setup(|app| {
            let settings = load_settings_from_store(app.handle());
            let initial_overlay = settings
                .overlays
                .get("liveHudOverlay")
                .cloned()
                .unwrap_or_default();
            let state = AppState::new(settings);
            app.manage(state.clone());

            #[cfg(windows)]
            if let Some(main_win) = app.get_webview_window("main") {
                apply_webview_low_memory(&main_win);
            }

            // Native Win32 per-widget Direct2D overlay thread (zero WebView2 / zero GPU)
            services::native_overlay::init(
                app.handle().clone(),
                state.http.clone(),
                initial_overlay,
            );

            let handle = app.handle().clone();
            let ddragon_state = state.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(version) =
                    services::ddragon::fetch_latest_version(&ddragon_state.http).await
                {
                    *ddragon_state.ddragon_version.lock().await = Some(version.clone());
                    let _ = tauri::Emitter::emit_to(
                        &handle,
                        "main",
                        "ddragon-ready",
                        serde_json::json!({ "version": version }),
                    );
                }
            });

            // Auto-start live poller (sleeps cheaply when League game window is absent)
            let live_handle = app.handle().clone();
            services::live_client::spawn_poller(live_handle, state.clone());

            // Event-driven League window tracker for Live HUD overlays
            services::window_tracker::start(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            lcu_connect,
            lcu_status,
            lcu_apply_rune_page,
            lcu_apply_summoner_spells,
            live_snapshot,
            ddragon_version,
            ddragon_champions,
            overlay_compat,
            show_overlay,
            hide_overlay,
            set_overlay_interaction,
            update_overlay_hud,
            update_overlay_settings,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
