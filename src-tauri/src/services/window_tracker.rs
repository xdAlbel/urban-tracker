//! Window tracker stub — sync overlay geometry to the League client window.
//!
//! Deferred implementation will:
//! - Poll `FindWindowA("RiotWindowClass", ...)` (or enum windows) for the game HWND
//! - Match overlay position/size to the League viewport
//! - Hide overlays when League is minimized or unfocused
//!
//! Not implemented in the scaffold pass.

#![allow(dead_code)]

#[derive(Debug, Clone, Default)]
pub struct LeagueWindowRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub visible: bool,
}

/// Placeholder: returns None until Win32 tracking is implemented.
pub fn find_league_window() -> Option<LeagueWindowRect> {
    // TODO: FindWindowA("RiotWindowClass", ...) / GetWindowRect / IsIconic
    None
}

/// Placeholder poll loop entrypoint.
pub fn start_tracking_stub() {
    // TODO: spawn timer that repositions overlay windows
}
