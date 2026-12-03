use crate::services::settings::AppSettings;
use crate::state::AppState;
use tauri::State;
use tauri_plugin_store::StoreExt;

const STORE_PATH: &str = "settings.json";
const SETTINGS_KEY: &str = "settings";

fn migrate_api_base_url(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    if trimmed.eq_ignore_ascii_case("https://urbanstats.lol")
        || trimmed.eq_ignore_ascii_case("http://urbanstats.lol")
    {
        return "https://api.urbanstats.lol".into();
    }
    url.to_string()
}

pub fn load_settings_from_store(app: &tauri::AppHandle) -> AppSettings {
    let Ok(store) = app.store(STORE_PATH) else {
        return AppSettings::default();
    };
    let mut settings: AppSettings = match store.get(SETTINGS_KEY) {
        Some(value) => serde_json::from_value(value).unwrap_or_default(),
        None => AppSettings::default(),
    };
    settings.urban_api_base_url = migrate_api_base_url(&settings.urban_api_base_url);
    settings
}

fn persist(app: &tauri::AppHandle, settings: &AppSettings) -> Result<(), String> {
    let store = app.store(STORE_PATH).map_err(|e| e.to_string())?;
    store.set(
        SETTINGS_KEY,
        serde_json::to_value(settings).map_err(|e| e.to_string())?,
    );
    store.save().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    Ok(state.settings.lock().await.clone())
}

#[tauri::command]
pub async fn save_settings(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    mut settings: AppSettings,
) -> Result<AppSettings, String> {
    {
        let mut current = state.settings.lock().await;
        // Never blank a stored Urban API key via a partial/default settings write.
        if settings.urban_api_key.trim().is_empty()
            && !current.urban_api_key.trim().is_empty()
        {
            settings.urban_api_key = current.urban_api_key.clone();
        }
        *current = settings.clone();
    }
    persist(&app, &settings)?;
    Ok(settings)
}
