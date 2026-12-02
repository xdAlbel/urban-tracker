use crate::services::riot_api;
use crate::state::AppState;
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub async fn riot_lookup_account(
    state: State<'_, AppState>,
    game_name: String,
    tag_line: String,
    routing: Option<String>,
) -> Result<Value, String> {
    let (api_key, settings_routing) = {
        let s = state.settings.lock().await;
        (s.riot_api_key.clone(), s.routing.clone())
    };
    let routing = routing
        .map(|r| r.trim().to_string())
        .filter(|r| !r.is_empty())
        .unwrap_or(settings_routing);
    riot_api::account_by_riot_id(&state.http, &api_key, &routing, &game_name, &tag_line).await
}

#[tauri::command]
pub async fn riot_account_by_puuid(
    state: State<'_, AppState>,
    puuid: String,
) -> Result<Value, String> {
    let (api_key, routing) = {
        let s = state.settings.lock().await;
        (s.riot_api_key.clone(), s.routing.clone())
    };
    riot_api::account_by_puuid(&state.http, &api_key, &routing, &puuid).await
}

#[tauri::command]
pub async fn riot_summoner_by_puuid(
    state: State<'_, AppState>,
    puuid: String,
    region: Option<String>,
) -> Result<Value, String> {
    let (api_key, settings_region) = {
        let s = state.settings.lock().await;
        (s.riot_api_key.clone(), s.region.clone())
    };
    let region = region
        .map(|r| r.trim().to_string())
        .filter(|r| !r.is_empty())
        .unwrap_or(settings_region);
    riot_api::summoner_by_puuid(&state.http, &api_key, &region, &puuid).await
}

#[tauri::command]
pub async fn riot_ranked_by_puuid(
    state: State<'_, AppState>,
    puuid: String,
) -> Result<Value, String> {
    let (api_key, region) = {
        let s = state.settings.lock().await;
        (s.riot_api_key.clone(), s.region.clone())
    };
    riot_api::ranked_by_puuid(&state.http, &api_key, &region, &puuid).await
}

#[tauri::command]
pub async fn riot_match_ids(
    state: State<'_, AppState>,
    puuid: String,
    count: Option<u32>,
) -> Result<Value, String> {
    let (api_key, routing) = {
        let s = state.settings.lock().await;
        (s.riot_api_key.clone(), s.routing.clone())
    };
    riot_api::match_ids_by_puuid(&state.http, &api_key, &routing, &puuid, count.unwrap_or(20)).await
}

#[tauri::command]
pub async fn riot_match(state: State<'_, AppState>, match_id: String) -> Result<Value, String> {
    let (api_key, routing) = {
        let s = state.settings.lock().await;
        (s.riot_api_key.clone(), s.routing.clone())
    };
    riot_api::match_by_id(&state.http, &api_key, &routing, &match_id).await
}

#[tauri::command]
pub async fn riot_match_timeline(
    state: State<'_, AppState>,
    match_id: String,
) -> Result<Value, String> {
    let (api_key, routing) = {
        let s = state.settings.lock().await;
        (s.riot_api_key.clone(), s.routing.clone())
    };
    riot_api::match_timeline_by_id(&state.http, &api_key, &routing, &match_id).await
}

#[tauri::command]
pub async fn riot_champion_masteries(
    state: State<'_, AppState>,
    puuid: String,
) -> Result<Value, String> {
    let (api_key, region) = {
        let s = state.settings.lock().await;
        (s.riot_api_key.clone(), s.region.clone())
    };
    riot_api::champion_masteries_by_puuid(&state.http, &api_key, &region, &puuid).await
}
