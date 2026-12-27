//! Event-driven League window tracking for Live HUD overlays (Borderless /
//! Windowed). Uses `SetWinEventHook` (OUTOFCONTEXT) and Win32 `SetWindowPos`
//! only — never Tauri `set_size` / `set_position`. Exclusive Full Screen is
//! not supported; Settings surfaces a Borderless note when `WindowMode=0`.

use crate::services::native_overlay::{self, AnchorRect};
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub const OVERLAY_TRACKING_EVENT: &str = "overlay-tracking";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LeagueWindowMode {
    Fullscreen,
    Borderless,
    Windowed,
    Unknown,
}

impl LeagueWindowMode {
    pub fn from_cfg_value(v: u8) -> Self {
        // game.cfg: 0 = Full Screen, 1 = Windowed, 2 = Borderless
        match v {
            0 => Self::Fullscreen,
            1 => Self::Windowed,
            2 => Self::Borderless,
            _ => Self::Unknown,
        }
    }

    pub fn overlay_compatible(self) -> bool {
        !matches!(self, Self::Fullscreen)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct CachedGameState {
    hwnd: isize,
    pid: u32,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    visible: bool,
    foreground: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayCompatStatus {
    pub window_mode: LeagueWindowMode,
    pub compatible: bool,
    pub game_window_found: bool,
    pub message: Option<String>,
    pub screen_width: i32,
    pub screen_height: i32,
    pub resolution_source: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayTrackingPayload {
    pub active: bool,
    pub foreground: bool,
    pub game_found: bool,
}

struct TrackerShared {
    app: AppHandle,
    desired: AtomicBool,
    pinned: AtomicBool,
    dirty: AtomicBool,
    cache: Mutex<Option<CachedGameState>>,
    last_emit: Mutex<Option<OverlayTrackingPayload>>,
    last_location_refresh: Mutex<Instant>,
    sticky_foreground: AtomicBool,
}

static TRACKER: OnceLock<TrackerShared> = OnceLock::new();
static STARTED: AtomicBool = AtomicBool::new(false);

const BORDERLESS_NOTE: &str = "Live HUD needs Borderless (or Windowed). In game: Esc → Video → Window Mode → Borderless.";

pub fn start(app: AppHandle) {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let shared = TrackerShared {
        app,
        desired: AtomicBool::new(false),
        pinned: AtomicBool::new(false),
        dirty: AtomicBool::new(true),
        cache: Mutex::new(None),
        last_emit: Mutex::new(None),
        last_location_refresh: Mutex::new(Instant::now() - Duration::from_secs(1)),
        sticky_foreground: AtomicBool::new(false),
    };
    let _ = TRACKER.set(shared);

    #[cfg(windows)]
    std::thread::Builder::new()
        .name("urban-overlay-tracker".into())
        .spawn(|| tracker_thread_win32())
        .ok();
}

pub fn set_overlay_desired(desired: bool, pinned: bool) {
    if let Some(t) = TRACKER.get() {
        t.desired.store(desired, Ordering::SeqCst);
        t.pinned.store(pinned, Ordering::SeqCst);
        if !desired {
            t.sticky_foreground.store(false, Ordering::SeqCst);
        }
        t.dirty.store(true, Ordering::SeqCst);
    }
}

pub fn is_game_window_present() -> bool {
    TRACKER
        .get()
        .and_then(|t| t.cache.lock().ok().and_then(|g| *g))
        .map(|g| g.hwnd != 0)
        .unwrap_or_else(game_window_present_once)
}

pub fn current_anchor_rect() -> Option<AnchorRect> {
    TRACKER
        .get()
        .and_then(|t| t.cache.lock().ok().and_then(|g| *g))
        .filter(|g| g.visible && g.width > 0 && g.height > 0)
        .map(|g| AnchorRect {
            x: g.x,
            y: g.y,
            width: g.width as i32,
            height: g.height as i32,
        })
}

pub fn overlay_compat_status(install_path: &str) -> OverlayCompatStatus {
    let mode = read_window_mode(install_path).unwrap_or(LeagueWindowMode::Unknown);
    let compatible = mode.overlay_compatible();
    let game_found = TRACKER
        .get()
        .and_then(|t| t.cache.lock().ok().and_then(|g| *g))
        .map(|g| g.hwnd != 0)
        .unwrap_or_else(game_window_present_once);

    let (anchor, resolution_source) = match current_anchor_rect() {
        Some(rect) => (rect, "game"),
        None => (native_overlay::primary_monitor_rect(), "monitor"),
    };

    OverlayCompatStatus {
        window_mode: mode,
        compatible,
        game_window_found: game_found,
        message: if compatible {
            None
        } else {
            Some(BORDERLESS_NOTE.to_string())
        },
        screen_width: anchor.width.max(640),
        screen_height: anchor.height.max(480),
        resolution_source,
    }
}

fn read_window_mode(install_path: &str) -> Option<LeagueWindowMode> {
    let path = find_game_cfg(install_path)?;
    let content = fs::read_to_string(path).ok()?;
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("WindowMode=") {
            let value = rest.trim().parse::<u8>().ok()?;
            return Some(LeagueWindowMode::from_cfg_value(value));
        }
    }
    None
}

fn find_game_cfg(install_path: &str) -> Option<PathBuf> {
    for base in league_install_bases(install_path) {
        let cfg = base.join("Config").join("game.cfg");
        if cfg.is_file() {
            return Some(cfg);
        }
    }
    None
}

fn league_install_bases(install_path: &str) -> Vec<PathBuf> {
    let mut bases: Vec<PathBuf> = Vec::new();
    if !install_path.trim().is_empty() {
        let base = PathBuf::from(install_path.trim());
        bases.push(base.clone());
        bases.push(base.join("League of Legends"));
    }
    bases.push(PathBuf::from(r"C:\Riot Games\League of Legends"));
    bases.push(PathBuf::from(r"D:\Riot Games\League of Legends"));
    bases.push(PathBuf::from(r"E:\Riot Games\League of Legends"));
    if let Some(home) = dirs::home_dir() {
        bases.push(home.join("Riot Games").join("League of Legends"));
    }
    bases
}

fn game_window_present_once() -> bool {
    #[cfg(windows)]
    {
        find_league_hwnd().is_some()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn find_league_hwnd() -> Option<isize> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::WindowsAndMessaging::FindWindowW;

    let class = wide("RiotWindowClass");
    let hwnd = unsafe { FindWindowW(PCWSTR(class.as_ptr()), PCWSTR::null()) }.ok()?;
    if hwnd.is_invalid() {
        return None;
    }
    Some(hwnd.0 as isize)
}

/// Bring the League client above other apps so Interactive edit isn't blocked
/// by overlapping windows. Overlay stays TOPMOST (NOACTIVATE) above League.
pub fn focus_league_client() -> bool {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            AllowSetForegroundWindow, BringWindowToTop, IsIconic, SetForegroundWindow,
            SetWindowPos, ShowWindow, HWND_TOP, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
            SW_RESTORE,
        };

        let Some(hwnd_val) = find_league_hwnd() else {
            return false;
        };
        let hwnd = HWND(hwnd_val as *mut _);
        unsafe {
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            // Caller (Urban) typically still holds foreground from the click that
            // entered Interactive — allow ourselves to hand it to League.
            let _ = AllowSetForegroundWindow(u32::MAX);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOP,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            let _ = BringWindowToTop(hwnd);
            let _ = SetForegroundWindow(hwnd);
        }
        true
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn rect_is_usable(x: i32, y: i32, width: i32, height: i32) -> bool {
    width >= 200 && height >= 200 && x > -30_000 && y > -30_000
}

#[cfg(windows)]
fn hwnd_pid(hwnd_val: isize) -> Option<u32> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;

    let hwnd = HWND(hwnd_val as *mut _);
    if hwnd.is_invalid() {
        return None;
    }
    let mut pid = 0u32;
    let _ = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == 0 {
        None
    } else {
        Some(pid)
    }
}

#[cfg(windows)]
fn is_league_foreground(league_hwnd: isize, league_pid: u32, sticky: bool) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    let fg = unsafe { GetForegroundWindow() };
    if fg.is_invalid() || fg.0.is_null() {
        return sticky;
    }
    let fg_val = fg.0 as isize;
    if fg_val == league_hwnd {
        return true;
    }
    match hwnd_pid(fg_val) {
        Some(pid) if pid == league_pid && league_pid != 0 => true,
        _ => false,
    }
}

#[cfg(windows)]
fn read_game_state(hwnd_val: isize, sticky_fg: bool) -> Option<CachedGameState> {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, IsIconic, IsWindow, IsWindowVisible,
    };

    let hwnd = HWND(hwnd_val as *mut _);
    if hwnd.is_invalid() || !unsafe { IsWindow(hwnd).as_bool() } {
        return None;
    }

    let pid = hwnd_pid(hwnd_val).unwrap_or(0);
    let iconic = unsafe { IsIconic(hwnd).as_bool() };
    let win_visible = unsafe { IsWindowVisible(hwnd).as_bool() };
    let foreground = is_league_foreground(hwnd_val, pid, sticky_fg);

    if iconic || !win_visible {
        return Some(CachedGameState {
            hwnd: hwnd_val,
            pid,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            visible: false,
            foreground: false,
        });
    }

    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect) }.ok()?;
    let width = rect.right.saturating_sub(rect.left);
    let height = rect.bottom.saturating_sub(rect.top);

    if !rect_is_usable(rect.left, rect.top, width, height) {
        return Some(CachedGameState {
            hwnd: hwnd_val,
            pid,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            visible: false,
            foreground,
        });
    }

    Some(CachedGameState {
        hwnd: hwnd_val,
        pid,
        x: rect.left,
        y: rect.top,
        width: width as u32,
        height: height as u32,
        visible: true,
        foreground,
    })
}

#[cfg(windows)]
fn event_needs_league_rebinding(event: u32) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::{
        EVENT_OBJECT_SHOW, EVENT_OBJECT_UNCLOAKED, EVENT_SYSTEM_FOREGROUND,
        EVENT_SYSTEM_MINIMIZEEND,
    };
    event == EVENT_SYSTEM_FOREGROUND
        || event == EVENT_OBJECT_SHOW
        || event == EVENT_OBJECT_UNCLOAKED
        || event == EVENT_SYSTEM_MINIMIZEEND
}

#[cfg(windows)]
fn rebind_league_hwnd(t: &TrackerShared, found_hwnd: Option<isize>) {
    let found = found_hwnd.unwrap_or_else(|| find_league_hwnd().unwrap_or(0));
    let cached = t
        .cache
        .lock()
        .ok()
        .and_then(|g| g.map(|s| s.hwnd))
        .unwrap_or(0);
    if found == 0 {
        if cached != 0 {
            if let Ok(mut g) = t.cache.lock() {
                *g = None;
            }
            t.sticky_foreground.store(false, Ordering::SeqCst);
            t.dirty.store(true, Ordering::SeqCst);
        }
        return;
    }
    if found == cached {
        t.dirty.store(true, Ordering::SeqCst);
        return;
    }
    let sticky = t.sticky_foreground.load(Ordering::SeqCst);
    if let Some(state) = read_game_state(found, sticky) {
        if let Ok(mut g) = t.cache.lock() {
            *g = Some(state);
        }
        t.dirty.store(true, Ordering::SeqCst);
    }
}

#[cfg(windows)]
unsafe extern "system" fn win_event_proc(
    _hook: windows::Win32::UI::Accessibility::HWINEVENTHOOK,
    event: u32,
    hwnd: windows::Win32::Foundation::HWND,
    id_object: i32,
    id_child: i32,
    _id_event_thread: u32,
    _dwms_event_time: u32,
) {
    use windows::Win32::UI::WindowsAndMessaging::{
        EVENT_OBJECT_CLOAKED, EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE,
        EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_SHOW, EVENT_OBJECT_UNCLOAKED,
        EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART,
        OBJID_WINDOW,
    };

    if id_object != OBJID_WINDOW.0 || id_child != 0 {
        return;
    }
    let Some(t) = TRACKER.get() else { return };
    if hwnd.is_invalid() {
        if event_needs_league_rebinding(event) {
            rebind_league_hwnd(t, None);
        } else if event == EVENT_SYSTEM_FOREGROUND {
            t.dirty.store(true, Ordering::SeqCst);
        }
        return;
    }

    let hwnd_val = hwnd.0 as isize;
    let cached_hwnd = t
        .cache
        .lock()
        .ok()
        .and_then(|g| g.map(|s| s.hwnd))
        .unwrap_or(0);

    match event {
        e if e == EVENT_OBJECT_DESTROY => {
            if cached_hwnd != 0 && hwnd_val == cached_hwnd {
                if let Ok(mut g) = t.cache.lock() {
                    *g = None;
                }
                t.sticky_foreground.store(false, Ordering::SeqCst);
                t.dirty.store(true, Ordering::SeqCst);
            }
            // New game window may already exist — rebind if possible.
            rebind_league_hwnd(t, None);
        }
        e if e == EVENT_SYSTEM_FOREGROUND
            || e == EVENT_OBJECT_SHOW
            || e == EVENT_OBJECT_UNCLOAKED
            || e == EVENT_SYSTEM_MINIMIZEEND =>
        {
            rebind_league_hwnd(t, None);
        }
        e if e == EVENT_OBJECT_HIDE
            || e == EVENT_OBJECT_CLOAKED
            || e == EVENT_SYSTEM_MINIMIZESTART =>
        {
            if cached_hwnd == 0 || hwnd_val == cached_hwnd {
                t.dirty.store(true, Ordering::SeqCst);
            }
        }
        e if e == EVENT_OBJECT_LOCATIONCHANGE => {
            if cached_hwnd != 0 && hwnd_val == cached_hwnd {
                if let Ok(mut last) = t.last_location_refresh.lock() {
                    if last.elapsed() < Duration::from_millis(50) {
                        t.dirty.store(true, Ordering::SeqCst);
                        return;
                    }
                    *last = Instant::now();
                }
                t.dirty.store(true, Ordering::SeqCst);
            }
        }
        _ => {}
    }
}

#[cfg(windows)]
fn tracker_thread_win32() {
    use windows::Win32::Foundation::{HANDLE, HWND};
    use windows::Win32::UI::Accessibility::SetWinEventHook;
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, IsWindow, MsgWaitForMultipleObjects, PeekMessageW, TranslateMessage,
        EVENT_OBJECT_CLOAKED, EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE,
        EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_SHOW, EVENT_OBJECT_UNCLOAKED,
        EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART, MSG,
        PM_REMOVE, QS_ALLINPUT, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS,
    };

    let flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
    let _hooks = unsafe {
        [
            SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(win_event_proc),
                0,
                0,
                flags,
            ),
            SetWinEventHook(
                EVENT_OBJECT_LOCATIONCHANGE,
                EVENT_OBJECT_LOCATIONCHANGE,
                None,
                Some(win_event_proc),
                0,
                0,
                flags,
            ),
            SetWinEventHook(
                EVENT_OBJECT_DESTROY,
                EVENT_OBJECT_DESTROY,
                None,
                Some(win_event_proc),
                0,
                0,
                flags,
            ),
            // League load/uncloak after consecutive games often fires these
            // instead of FOREGROUND — keep overlay show/hide event-driven.
            SetWinEventHook(
                EVENT_OBJECT_SHOW,
                EVENT_OBJECT_HIDE,
                None,
                Some(win_event_proc),
                0,
                0,
                flags,
            ),
            SetWinEventHook(
                EVENT_OBJECT_CLOAKED,
                EVENT_OBJECT_UNCLOAKED,
                None,
                Some(win_event_proc),
                0,
                0,
                flags,
            ),
            SetWinEventHook(
                EVENT_SYSTEM_MINIMIZESTART,
                EVENT_SYSTEM_MINIMIZEEND,
                None,
                Some(win_event_proc),
                0,
                0,
                flags,
            ),
        ]
    };

    loop {
        let (game_known, desired_now) = TRACKER
            .get()
            .map(|t| {
                let known = t.cache.lock().ok().map(|g| g.is_some()).unwrap_or(false);
                (known, t.desired.load(Ordering::SeqCst))
            })
            .unwrap_or((false, false));
        let timeout_ms: u32 = if game_known {
            1000
        } else if desired_now {
            500
        } else {
            1500
        };

        unsafe {
            let _ = MsgWaitForMultipleObjects(None::<&[HANDLE]>, false, timeout_ms, QS_ALLINPUT);
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }

        let Some(t) = TRACKER.get() else { continue };

        // Heartbeat on the existing wait timeout: rebind if cached hwnd died
        // or a new RiotWindowClass replaced it between games.
        let cached_hwnd = t
            .cache
            .lock()
            .ok()
            .and_then(|g| g.map(|s| s.hwnd))
            .unwrap_or(0);
        let found = find_league_hwnd().unwrap_or(0);
        let cached_alive = if cached_hwnd == 0 {
            false
        } else {
            let hwnd = HWND(cached_hwnd as *mut _);
            !hwnd.is_invalid() && unsafe { IsWindow(hwnd).as_bool() }
        };
        if found != 0 && (found != cached_hwnd || !cached_alive) {
            // Pass found so rebind skips a second FindWindow.
            rebind_league_hwnd(t, Some(found));
        } else if found == 0 && cached_hwnd != 0 {
            if !cached_alive {
                if let Ok(mut g) = t.cache.lock() {
                    *g = None;
                }
                t.sticky_foreground.store(false, Ordering::SeqCst);
                t.dirty.store(true, Ordering::SeqCst);
            }
        }

        if t.dirty.swap(false, Ordering::SeqCst) {
            refresh_and_apply(t);
        }
    }
}

#[cfg(windows)]
fn refresh_and_apply(t: &TrackerShared) {
    let current_hwnd = t
        .cache
        .lock()
        .ok()
        .and_then(|g| g.map(|s| s.hwnd))
        .unwrap_or(0);
    let sticky = t.sticky_foreground.load(Ordering::SeqCst);

    if current_hwnd != 0 {
        match read_game_state(current_hwnd, sticky) {
            Some(state) => {
                t.sticky_foreground
                    .store(state.foreground && state.visible, Ordering::SeqCst);
                if let Ok(mut g) = t.cache.lock() {
                    *g = Some(state);
                }
            }
            None => {
                if let Ok(mut g) = t.cache.lock() {
                    *g = None;
                }
                t.sticky_foreground.store(false, Ordering::SeqCst);
            }
        }
    }

    let desired = t.desired.load(Ordering::SeqCst);
    let pinned = t.pinned.load(Ordering::SeqCst);
    let game = t.cache.lock().ok().and_then(|g| *g);

    let (should_show, target) = if !desired {
        (false, None)
    } else if pinned {
        if let Some(g) = game.filter(|g| g.visible && g.width > 0 && g.height > 0) {
            (true, Some((g.x, g.y, g.width as i32, g.height as i32)))
        } else {
            (true, None)
        }
    } else if let Some(g) = game {
        let show = g.visible && g.foreground && g.width > 0 && g.height > 0;
        (
            show,
            if show {
                Some((g.x, g.y, g.width as i32, g.height as i32))
            } else {
                None
            },
        )
    } else {
        (false, None)
    };

    let anchor_rect = target
        .filter(|(x, y, w, h)| rect_is_usable(*x, *y, *w, *h))
        .map(|(x, y, w, h)| AnchorRect {
            x,
            y,
            width: w,
            height: h,
        });
    native_overlay::set_anchor(should_show, anchor_rect);

    let payload = OverlayTrackingPayload {
        active: should_show,
        foreground: game.map(|g| g.foreground).unwrap_or(false),
        game_found: game.is_some(),
    };
    let should_emit = match t.last_emit.lock() {
        Ok(mut last) => {
            let diff = last.as_ref() != Some(&payload);
            if diff {
                *last = Some(payload.clone());
            }
            diff
        }
        Err(_) => true,
    };
    if should_emit {
        let _ = t.app.emit_to("main", OVERLAY_TRACKING_EVENT, payload);
    }
}
