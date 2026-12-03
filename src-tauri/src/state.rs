use crate::services::settings::AppSettings;
use serde_json::Value;
use std::sync::Arc;
use tokio::sync::Mutex;

#[derive(Clone)]
pub struct AppState {
    pub settings: Arc<Mutex<AppSettings>>,
    pub http: reqwest::Client,
    pub lcu: Arc<Mutex<LcuRuntime>>,
    pub live: Arc<Mutex<LiveRuntime>>,
    pub ddragon_version: Arc<Mutex<Option<String>>>,
}

#[derive(Default)]
pub struct LcuRuntime {
    pub connected: bool,
    pub port: Option<u16>,
    pub password: Option<String>,
    pub summoner: Option<Value>,
    pub champ_select: Option<Value>,
    pub current_runes: Option<Value>,
    pub gameflow_phase: String,
    pub lobby: Option<Value>,
    pub lobby_member_count: u32,
    /// Riot platform shard from `/riotclient/region-locale` (e.g. "EUW", "euw").
    pub platform_region: Option<String>,
    pub ws_running: bool,
}

#[derive(Default)]
pub struct LiveRuntime {
    pub polling: bool,
    pub in_game: bool,
    pub snapshot: Option<Value>,
}

impl AppState {
    pub fn new(settings: AppSettings) -> Self {
        let http = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .expect("failed to build HTTP client");

        Self {
            settings: Arc::new(Mutex::new(settings)),
            http,
            lcu: Arc::new(Mutex::new(LcuRuntime::default())),
            live: Arc::new(Mutex::new(LiveRuntime::default())),
            ddragon_version: Arc::new(Mutex::new(None)),
        }
    }
}
