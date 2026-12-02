mod commands;
mod services;
mod state;

use commands::ddragon::{ddragon_champions, ddragon_refresh, ddragon_version};
use commands::lcu::{
    lcu_apply_rune_page, lcu_apply_summoner_spells, lcu_champ_select, lcu_connect,
    lcu_current_runes, lcu_push_item_set, lcu_push_rune_page, lcu_status,
};
use commands::live::{live_fetch_once, live_snapshot, live_start, live_stop};
use commands::overlay::{
    hide_overlay, list_overlays, overlay_compat, set_overlay_interaction, show_overlay,
};
use commands::riot::{
    riot_account_by_puuid, riot_champion_masteries, riot_lookup_account, riot_match,
    riot_match_ids, riot_match_timeline, riot_ranked_by_puuid, riot_summoner_by_puuid,
};
use commands::settings::{get_settings, load_settings_from_store, save_settings};
use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .setup(|app| {
            let settings = load_settings_from_store(app.handle());
            let state = AppState::new(settings);
            app.manage(state.clone());

            let handle = app.handle().clone();
            let ddragon_state = state.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(version) =
                    services::ddragon::fetch_latest_version(&ddragon_state.http).await
                {
                    *ddragon_state.ddragon_version.lock().await = Some(version.clone());
                    let _ = tauri::Emitter::emit(
                        &handle,
                        "ddragon-ready",
                        serde_json::json!({ "version": version }),
                    );
                }
            });

            // Auto-start live poller (idle until a game is active)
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
            lcu_champ_select,
            lcu_current_runes,
            lcu_push_rune_page,
            lcu_apply_rune_page,
            lcu_apply_summoner_spells,
            lcu_push_item_set,
            live_start,
            live_stop,
            live_snapshot,
            live_fetch_once,
            ddragon_refresh,
            ddragon_version,
            ddragon_champions,
            riot_lookup_account,
            riot_account_by_puuid,
            riot_summoner_by_puuid,
            riot_ranked_by_puuid,
            riot_match_ids,
            riot_match,
            riot_match_timeline,
            riot_champion_masteries,
            list_overlays,
            overlay_compat,
            show_overlay,
            hide_overlay,
            set_overlay_interaction,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
