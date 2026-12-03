use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InteractionMode {
    ClickThrough,
    Interactive,
}

impl Default for InteractionMode {
    fn default() -> Self {
        Self::ClickThrough
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum OverlayBuildLayout {
    Horizontal,
    Vertical,
}

impl Default for OverlayBuildLayout {
    fn default() -> Self {
        Self::Horizontal
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayWidgetSettings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default = "default_background")]
    pub background: String,
    #[serde(default = "default_opacity")]
    pub opacity: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<OverlayBuildLayout>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_alternatives: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<u8>,
}

fn default_true() -> bool {
    true
}

fn default_background() -> String {
    "#0e1116".into()
}

fn default_opacity() -> u8 {
    70
}

fn default_border_radius() -> u8 {
    10
}

fn default_skill_widget() -> OverlayWidgetSettings {
    OverlayWidgetSettings {
        enabled: true,
        x: 38.0,
        y: 6.0,
        background: default_background(),
        opacity: default_opacity(),
        layout: None,
        show_alternatives: None,
        font_size: None,
    }
}

fn default_build_widget() -> OverlayWidgetSettings {
    OverlayWidgetSettings {
        enabled: true,
        x: 32.0,
        y: 86.0,
        background: default_background(),
        opacity: default_opacity(),
        layout: Some(OverlayBuildLayout::Horizontal),
        show_alternatives: Some(true),
        font_size: None,
    }
}

fn default_gold_widget() -> OverlayWidgetSettings {
    OverlayWidgetSettings {
        enabled: true,
        x: 1.5,
        y: 28.0,
        background: default_background(),
        opacity: default_opacity(),
        layout: None,
        show_alternatives: None,
        font_size: Some(16),
    }
}

fn default_stacks_widget() -> OverlayWidgetSettings {
    OverlayWidgetSettings {
        enabled: true,
        x: 82.0,
        y: 28.0,
        background: default_background(),
        opacity: default_opacity(),
        layout: None,
        show_alternatives: None,
        font_size: Some(16),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayWidgets {
    #[serde(default = "default_skill_widget")]
    pub skill: OverlayWidgetSettings,
    #[serde(default = "default_build_widget")]
    pub build: OverlayWidgetSettings,
    #[serde(default = "default_gold_widget")]
    pub gold: OverlayWidgetSettings,
    #[serde(default = "default_stacks_widget")]
    pub stacks: OverlayWidgetSettings,
}

impl Default for OverlayWidgets {
    fn default() -> Self {
        Self {
            skill: default_skill_widget(),
            build: default_build_widget(),
            gold: default_gold_widget(),
            stacks: default_stacks_widget(),
        }
    }
}

fn default_show_titles() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlaySettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub interaction_mode: InteractionMode,
    #[serde(default = "default_show_titles")]
    pub show_titles: bool,
    #[serde(default = "default_border_radius")]
    pub border_radius: u8,
    #[serde(default)]
    pub widgets: OverlayWidgets,
}

impl Default for OverlaySettings {
    fn default() -> Self {
        Self {
            enabled: false,
            interaction_mode: InteractionMode::ClickThrough,
            show_titles: true,
            border_radius: default_border_radius(),
            widgets: OverlayWidgets::default(),
        }
    }
}

fn default_urban_api_base_url() -> String {
    "https://api.urbanstats.lol".into()
}

fn default_overlays() -> HashMap<String, OverlaySettings> {
    let mut overlays = HashMap::new();
    overlays.insert("liveHudOverlay".into(), OverlaySettings::default());
    overlays
}

/// Persisted player identity for offline Profile / match history (no LCU puuid).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LinkedSummoner {
    #[serde(default)]
    pub game_name: String,
    #[serde(default)]
    pub tag_line: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile_icon_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summoner_level: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub region: String,
    pub routing: String,
    pub live_poll_ms: u64,
    pub league_install_path: String,
    #[serde(default = "default_overlays")]
    pub overlays: HashMap<String, OverlaySettings>,
    #[serde(default = "default_urban_api_base_url")]
    pub urban_api_base_url: String,
    #[serde(default)]
    pub urban_api_key: String,
    /// Auto-apply top recommended rune page on hover/pick change.
    #[serde(default)]
    pub auto_import_runes: bool,
    /// Auto-apply top recommended summoner pair on hover/pick change.
    #[serde(default)]
    pub auto_import_summoners: bool,
    /// Preferred Flash keybind slot: "D" (spell1) or "F" (spell2).
    #[serde(default = "default_preferred_flash_slot")]
    pub preferred_flash_slot: String,
    /// Last LCU-linked Riot ID so Profile works with League closed.
    #[serde(default)]
    pub linked_summoner: Option<LinkedSummoner>,
}

fn default_preferred_flash_slot() -> String {
    "D".into()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            region: "euw1".into(),
            routing: "europe".into(),
            live_poll_ms: 750,
            league_install_path: String::new(),
            overlays: default_overlays(),
            urban_api_base_url: default_urban_api_base_url(),
            urban_api_key: String::new(),
            auto_import_runes: false,
            auto_import_summoners: false,
            preferred_flash_slot: default_preferred_flash_slot(),
            linked_summoner: None,
        }
    }
}

pub const OVERLAY_IDS: &[&str] = &["liveHudOverlay"];
