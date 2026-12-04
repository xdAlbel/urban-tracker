use crate::state::AppState;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::time::{sleep, Duration};

const LIVE_URL: &str = "https://127.0.0.1:2999/liveclientdata/allgamedata";

pub async fn fetch_all_game_data(http: &reqwest::Client) -> Result<Value, String> {
    let res = http
        .get(LIVE_URL)
        .send()
        .await
        .map_err(|e| format!("Live Client: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("Live Client: HTTP {}", res.status()));
    }

    res.json::<Value>()
        .await
        .map_err(|e| format!("Live Client parse: {e}"))
}

pub fn spawn_poller(app: AppHandle, state: AppState) {
    tauri::async_runtime::spawn(async move {
        {
            let mut live = state.live.lock().await;
            if live.polling {
                return;
            }
            live.polling = true;
        }

        loop {
            let poll_ms = {
                let settings = state.settings.lock().await;
                settings.live_poll_ms.max(250)
            };

            let was_in_game = {
                let live = state.live.lock().await;
                if !live.polling {
                    break;
                }
                live.in_game
            };

            // Skip HTTPS polling to port 2999 when League's game window is absent.
            if !was_in_game && !crate::services::window_tracker::is_game_window_present() {
                sleep(Duration::from_millis(2000)).await;
                continue;
            }

            match fetch_all_game_data(&state.http).await {
                Ok(data) => {
                    {
                        let mut live = state.live.lock().await;
                        live.in_game = true;
                        live.snapshot = Some(data.clone());
                    }
                    let _ = app.emit_to("main", "live-update", data);
                }
                Err(_) => {
                    let mut live = state.live.lock().await;
                    if live.in_game {
                        live.in_game = false;
                        live.snapshot = None;
                        let _ = app.emit_to(
                            "main",
                            "live-status",
                            json!({ "inGame": false, "message": "not in game" }),
                        );
                    }
                }
            }

            sleep(Duration::from_millis(poll_ms)).await;
        }

        let mut live = state.live.lock().await;
        live.polling = false;
    });
}
