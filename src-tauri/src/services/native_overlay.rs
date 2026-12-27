//! Native Win32 per-widget layered overlay renderer (Direct2D software + DirectWrite + WIC).
//!
//! Replaces the full-screen transparent WebView2 overlay with 4 tiny per-widget
//! `WS_EX_LAYERED` windows updated via `UpdateLayeredWindow` ONLY when data changes:
//! - Zero second WebView2 renderer (~80-120 MB RAM saved)
//! - Zero D3D11/GPU context (uses `D2D1_RENDER_TARGET_TYPE_SOFTWARE` -> zero GPU contention with League)
//! - Zero full-screen transparent sheet over the game (only tiny corner rects)
//! - Destroys all native HWNDs completely when hidden or when the app exits.

use crate::services::settings::{
    InteractionMode, OverlayBuildLayout, OverlaySettings, OverlayWidgetSettings,
};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_store::StoreExt;

pub const OVERLAY_LAYOUT_EVENT: &str = "overlay-layout";
pub const OVERLAY_PREVIEW_EVENT: &str = "overlay-preview";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlaySkillPayload {
    pub last: Option<String>,
    pub current: Option<String>,
    pub next: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayBuildStep {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub primary_ids: Vec<u32>,
    #[serde(default)]
    pub alt_ids: Vec<u32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayBuildPayload {
    #[serde(default)]
    pub steps: Vec<OverlayBuildStep>,
    #[serde(default)]
    pub next_index: usize,
    #[serde(default)]
    pub off_path: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayLaneDiff {
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub diff: i32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayStacksPayload {
    #[serde(default)]
    pub active: bool,
    pub key: Option<String>,
    pub mode: Option<String>,
    #[serde(default)]
    pub unit: String,
    pub current_stacks: Option<f64>,
    #[serde(default)]
    pub goal_now: f64,
    #[serde(default)]
    pub target_goal: f64,
    pub pace_delta: Option<f64>,
    pub stacks_per_min: Option<f64>,
    #[serde(default)]
    pub eta_label: String,
    pub goal_at_label: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayHudPayload {
    #[serde(default)]
    pub in_game: bool,
    #[serde(default)]
    pub champion_id: u32,
    #[serde(default)]
    pub level: u32,
    #[serde(default)]
    pub skill: OverlaySkillPayload,
    #[serde(default)]
    pub build: OverlayBuildPayload,
    #[serde(default)]
    pub items: Vec<u32>,
    #[serde(default)]
    pub lanes: Vec<OverlayLaneDiff>,
    #[serde(default)]
    pub team_diff: i32,
    #[serde(default)]
    pub stacks: OverlayStacksPayload,
    /// Pre-resolved Data Dragon icon URLs keyed by `"skill:Q"` / `"item:3031"`.
    #[serde(default)]
    pub icon_urls: HashMap<String, String>,
    /// True when showing sample preview widgets from Settings.
    #[serde(default)]
    pub preview: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AnchorRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

struct SharedOverlayState {
    app: AppHandle,
    http: reqwest::Client,
    settings: OverlaySettings,
    hud: OverlayHudPayload,
    /// True while overlay is desired by show_overlay (false after hide_overlay).
    desired: bool,
    /// True when League is visible/foreground or preview is pinned.
    anchor_visible: bool,
    /// Target monitor or League window rect.
    anchor: Option<AnchorRect>,
    /// Raw PNG/image bytes waiting to be decoded on the GUI thread (drained on decode).
    pending_icons: HashMap<String, Vec<u8>>,
    /// URLs already downloaded/decoded (bounded) so we never re-fetch them.
    known_icons: HashSet<String>,
    /// URLs currently being fetched so we never double-download.
    in_flight: HashSet<String>,
    /// Win32 GUI thread ID for PostThreadMessageW wakeups.
    thread_id: u32,
    /// Shutdown signal.
    shutting_down: bool,
}

static OVERLAY: OnceLock<Mutex<SharedOverlayState>> = OnceLock::new();

#[cfg(windows)]
const WM_OVERLAY_SYNC: u32 = windows::Win32::UI::WindowsAndMessaging::WM_APP + 1;
#[cfg(windows)]
const WM_OVERLAY_SHUTDOWN: u32 = windows::Win32::UI::WindowsAndMessaging::WM_APP + 2;

pub fn init(app: AppHandle, http: reqwest::Client, initial: OverlaySettings) {
    let shared = SharedOverlayState {
        app,
        http,
        settings: initial,
        hud: OverlayHudPayload::default(),
        desired: false,
        anchor_visible: false,
        anchor: None,
        pending_icons: HashMap::new(),
        known_icons: HashSet::new(),
        in_flight: HashSet::new(),
        thread_id: 0,
        shutting_down: false,
    };
    if OVERLAY.set(Mutex::new(shared)).is_err() {
        return;
    }

    #[cfg(windows)]
    {
        let _ = std::thread::Builder::new()
            .name("urban-native-overlay".into())
            .spawn(win32_impl::overlay_thread_main);
    }
}

fn wake_overlay_thread(msg: u32) {
    #[cfg(windows)]
    {
        let tid = OVERLAY
            .get()
            .and_then(|m| m.lock().ok().map(|g| g.thread_id))
            .unwrap_or(0);
        if tid != 0 {
            unsafe {
                let _ = windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                    tid,
                    msg,
                    windows::Win32::Foundation::WPARAM(0),
                    windows::Win32::Foundation::LPARAM(0),
                );
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = msg;
    }
}

pub fn primary_monitor_rect() -> AnchorRect {
    #[cfg(windows)]
    {
        win32_impl::primary_monitor_rect()
    }
    #[cfg(not(windows))]
    {
        AnchorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }
    }
}

pub fn show(settings: OverlaySettings, anchor: Option<AnchorRect>) {
    if let Some(m) = OVERLAY.get() {
        if let Ok(mut g) = m.lock() {
            g.settings = settings;
            g.desired = true;
            g.anchor_visible = true;
            if anchor.is_some() {
                g.anchor = anchor;
            }
        }
        #[cfg(windows)]
        wake_overlay_thread(WM_OVERLAY_SYNC);
    }
}

pub fn hide() {
    if let Some(m) = OVERLAY.get() {
        if let Ok(mut g) = m.lock() {
            g.desired = false;
            g.anchor_visible = false;
            g.hud.preview = false;
        }
        #[cfg(windows)]
        wake_overlay_thread(WM_OVERLAY_SYNC);
    }
}

pub fn shutdown() {
    if let Some(m) = OVERLAY.get() {
        if let Ok(mut g) = m.lock() {
            g.shutting_down = true;
            g.desired = false;
            g.anchor_visible = false;
        }
        #[cfg(windows)]
        wake_overlay_thread(WM_OVERLAY_SHUTDOWN);
    }
}

pub fn set_anchor(visible: bool, anchor: Option<AnchorRect>) {
    if let Some(m) = OVERLAY.get() {
        let mut changed = false;
        if let Ok(mut g) = m.lock() {
            if g.anchor_visible != visible {
                g.anchor_visible = visible;
                changed = true;
            }
            if anchor.is_some() && g.anchor != anchor {
                g.anchor = anchor;
                changed = true;
            }
        }
        if changed {
            #[cfg(windows)]
            wake_overlay_thread(WM_OVERLAY_SYNC);
        }
    }
}

pub fn update_settings(settings: OverlaySettings) {
    if let Some(m) = OVERLAY.get() {
        if let Ok(mut g) = m.lock() {
            g.settings = settings;
        }
        #[cfg(windows)]
        wake_overlay_thread(WM_OVERLAY_SYNC);
    }
}

pub fn set_interaction_mode(mode: InteractionMode) {
    if let Some(m) = OVERLAY.get() {
        if let Ok(mut g) = m.lock() {
            g.settings.interaction_mode = mode;
        }
        #[cfg(windows)]
        wake_overlay_thread(WM_OVERLAY_SYNC);
    }
}

pub fn update_hud(payload: OverlayHudPayload) {
    let mut to_fetch: Vec<String> = Vec::new();
    let mut http_client: Option<reqwest::Client> = None;

    if let Some(m) = OVERLAY.get() {
        if let Ok(mut g) = m.lock() {
            for url in payload.icon_urls.values() {
                if !url.is_empty()
                    && !g.known_icons.contains(url)
                    && !g.pending_icons.contains_key(url)
                    && !g.in_flight.contains(url)
                {
                    g.in_flight.insert(url.clone());
                    to_fetch.push(url.clone());
                }
            }
            if !to_fetch.is_empty() {
                http_client = Some(g.http.clone());
            }
            g.hud = payload;
        }
        #[cfg(windows)]
        wake_overlay_thread(WM_OVERLAY_SYNC);
    }

    if let Some(client) = http_client {
        for url in to_fetch {
            let http = client.clone();
            tauri::async_runtime::spawn(async move {
                let bytes = match http.get(&url).send().await {
                    Ok(res) if res.status().is_success() => res.bytes().await.ok().map(|b| b.to_vec()),
                    _ => None,
                };
                if let Some(m) = OVERLAY.get() {
                    let mut should_wake = false;
                    if let Ok(mut g) = m.lock() {
                        g.in_flight.remove(&url);
                        if let Some(b) = bytes {
                            if g.known_icons.len() >= 96 {
                                g.known_icons.clear();
                            }
                            g.known_icons.insert(url.clone());
                            g.pending_icons.insert(url, b);
                            should_wake = true;
                        }
                    }
                    if should_wake {
                        #[cfg(windows)]
                        wake_overlay_thread(WM_OVERLAY_SYNC);
                    }
                }
            });
        }
    }
}

fn persist_settings_async(app: AppHandle, next_overlay: OverlaySettings, exited_interactive: bool) {
    let _ = app.emit_to("main", OVERLAY_LAYOUT_EVENT, &next_overlay);
    if exited_interactive {
        let _ = app.emit_to(
            "main",
            OVERLAY_PREVIEW_EVENT,
            serde_json::json!({ "preview": false }),
        );
    }
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let snapshot = {
            let mut s = state.settings.lock().await;
            s.overlays
                .insert("liveHudOverlay".to_string(), next_overlay);
            s.clone()
        };
        if let Ok(store) = app.store("settings.json") {
            if let Ok(val) = serde_json::to_value(&snapshot) {
                store.set("settings", val);
                let _ = store.save();
            }
        }
    });
}

#[cfg(windows)]
mod win32_impl {
    use super::*;
    use std::cell::RefCell;
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    use windows::core::w;
    use windows::Foundation::Numerics::Matrix3x2;
    use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
    use windows::Win32::Graphics::Direct2D::Common::{
        D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_BEZIER_SEGMENT, D2D1_COLOR_F,
        D2D1_FIGURE_BEGIN_FILLED, D2D1_FIGURE_END_CLOSED, D2D1_FILL_MODE_ALTERNATE,
        D2D1_PIXEL_FORMAT, D2D_POINT_2F, D2D_RECT_F, D2D_SIZE_U,
    };
    use windows::Win32::Graphics::Direct2D::{
        D2D1CreateFactory, ID2D1Bitmap, ID2D1DCRenderTarget, ID2D1Factory, ID2D1PathGeometry,
        D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, D2D1_BITMAP_PROPERTIES, D2D1_DRAW_TEXT_OPTIONS_NONE,
        D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_FEATURE_LEVEL_DEFAULT,
        D2D1_RENDER_TARGET_PROPERTIES, D2D1_RENDER_TARGET_TYPE_SOFTWARE,
        D2D1_RENDER_TARGET_USAGE_NONE, D2D1_ROUNDED_RECT, D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE,
    };
    use windows::Win32::Graphics::DirectWrite::{
        DWriteCreateFactory, IDWriteFactory, IDWriteTextFormat, DWRITE_FACTORY_TYPE_SHARED,
        DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_WEIGHT,
        DWRITE_FONT_WEIGHT_BOLD, DWRITE_FONT_WEIGHT_MEDIUM, DWRITE_FONT_WEIGHT_SEMI_BOLD,
        DWRITE_PARAGRAPH_ALIGNMENT_CENTER, DWRITE_TEXT_ALIGNMENT, DWRITE_TEXT_ALIGNMENT_CENTER,
        DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_TEXT_ALIGNMENT_TRAILING,
        DWRITE_WORD_WRAPPING_NO_WRAP,
    };
    use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetMonitorInfoW,
        MonitorFromPoint, SelectObject, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER,
        BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
    };
    use windows::Win32::Graphics::Imaging::{
        CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICImagingFactory,
        WICBitmapDitherTypeNone, WICBitmapInterpolationModeFant, WICBitmapPaletteTypeCustom,
        WICDecodeMetadataCacheOnDemand,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetCursorPos,
        GetMessageW, GetWindowLongPtrW, GetWindowRect, LoadCursorW, RegisterClassW, SetCursor,
        SetWindowLongPtrW, SetWindowPos, ShowWindow, TranslateMessage, UpdateLayeredWindow,
        GWLP_USERDATA, GWL_EXSTYLE, HWND_TOPMOST, IDC_HAND, IDC_SIZEALL, MSG, SWP_NOACTIVATE,
        SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, ULW_ALPHA, WM_LBUTTONDOWN, WM_LBUTTONUP,
        WM_MOUSEMOVE, WM_NCHITTEST, WM_SETCURSOR, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP, HTCLIENT,
    };

    #[derive(Clone, Copy, PartialEq, Eq, Hash)]
    #[repr(isize)]
    enum Slot {
        Skill = 1,
        Build = 2,
        Gold = 3,
        Stacks = 4,
        ControlBar = 5,
    }

    impl Slot {
        fn from_isize(v: isize) -> Option<Self> {
            match v {
                1 => Some(Self::Skill),
                2 => Some(Self::Build),
                3 => Some(Self::Gold),
                4 => Some(Self::Stacks),
                5 => Some(Self::ControlBar),
                _ => None,
            }
        }
    }

    struct Dragging {
        slot: Slot,
        start_cursor: POINT,
        start_win: POINT,
        win_w: i32,
        win_h: i32,
    }

    struct OverlayRuntime {
        _d2d: ID2D1Factory,
        dwrite: IDWriteFactory,
        wic: IWICImagingFactory,
        dc_rt: ID2D1DCRenderTarget,
        /// Exact vector geometry of public/gold_icon_{ally,enemy}.svg (48x48 viewBox), built once.
        gold_geom: Option<ID2D1PathGeometry>,
        windows: HashMap<Slot, HWND>,
        sizes: HashMap<Slot, (i32, i32)>,
        /// Pre-scaled, rounded-corner-masked ID2D1Bitmaps cached once per icon URL.
        icon_bitmaps: HashMap<String, ID2D1Bitmap>,
        /// Per-widget render fingerprint so unchanged widgets skip DIB/D2D/UpdateLayeredWindow.
        last_hashes: HashMap<Slot, u64>,
        interactive: bool,
        anchor: AnchorRect,
        dragging: Option<Dragging>,
    }

    thread_local! {
        static RUNTIME: RefCell<Option<OverlayRuntime>> = const { RefCell::new(None) };
    }

    pub(super) fn primary_monitor_rect() -> AnchorRect {
        unsafe {
            let mon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                rcMonitor: RECT::default(),
                rcWork: RECT::default(),
                dwFlags: 0,
            };
            if GetMonitorInfoW(mon, &mut info).as_bool() {
                let r = info.rcMonitor;
                let w = (r.right - r.left).max(640);
                let h = (r.bottom - r.top).max(480);
                return AnchorRect {
                    x: r.left,
                    y: r.top,
                    width: w,
                    height: h,
                };
            }
        }
        AnchorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }
    }

    fn parse_hex_color(hex: &str, alpha: f32) -> D2D1_COLOR_F {
        let s = hex.trim().trim_start_matches('#');
        let (r, g, b) = if s.len() == 6 {
            let rv = u8::from_str_radix(&s[0..2], 16).unwrap_or(14);
            let gv = u8::from_str_radix(&s[2..4], 16).unwrap_or(17);
            let bv = u8::from_str_radix(&s[4..6], 16).unwrap_or(22);
            (rv as f32 / 255.0, gv as f32 / 255.0, bv as f32 / 255.0)
        } else {
            (14.0 / 255.0, 17.0 / 255.0, 22.0 / 255.0)
        };
        D2D1_COLOR_F {
            r,
            g,
            b,
            a: alpha.clamp(0.0, 1.0),
        }
    }

    const COLOR_TEXT: D2D1_COLOR_F = D2D1_COLOR_F {
        r: 232.0 / 255.0,
        g: 238.0 / 255.0,
        b: 247.0 / 255.0,
        a: 1.0,
    };
    const COLOR_MUTED: D2D1_COLOR_F = D2D1_COLOR_F {
        r: 139.0 / 255.0,
        g: 155.0 / 255.0,
        b: 180.0 / 255.0,
        a: 1.0,
    };
    const COLOR_ACCENT: D2D1_COLOR_F = D2D1_COLOR_F {
        r: 200.0 / 255.0,
        g: 163.0 / 255.0,
        b: 91.0 / 255.0,
        a: 1.0,
    };
    const COLOR_DANGER: D2D1_COLOR_F = D2D1_COLOR_F {
        r: 229.0 / 255.0,
        g: 72.0 / 255.0,
        b: 77.0 / 255.0,
        a: 1.0,
    };
    const COLOR_TRANSPARENT: D2D1_COLOR_F = D2D1_COLOR_F {
        r: 0.0,
        g: 0.0,
        b: 0.0,
        a: 0.0,
    };

    /// Build the exact 48x48 coin-stack vector path from gold_icon_ally.svg once at startup.
    fn build_gold_geometry(d2d: &ID2D1Factory) -> Option<ID2D1PathGeometry> {
        let p = |x: f32, y: f32| D2D_POINT_2F {
            x: x + 1.3905,
            y: y + 3.734375,
        };
        unsafe {
            let geom = d2d.CreatePathGeometry().ok()?;
            let sink = geom.Open().ok()?;
            sink.SetFillMode(D2D1_FILL_MODE_ALTERNATE);

            // Outer coin stack silhouette
            sink.BeginFigure(p(28.050781, 4.1640625), D2D1_FIGURE_BEGIN_FILLED);
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(19.29073, 4.1640322),
                point2: p(12.189308, 7.1808903),
                point3: p(12.189453, 10.902344),
            });
            sink.AddLine(p(12.189453, 17.125));
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(5.5970365, 18.011972),
                point2: p(3.683468, 20.611131),
                point3: p(3.6835938, 23.548828),
            });
            sink.AddLine(p(3.6855438, 33.277344));
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(3.6853996, 36.998797),
                point2: p(10.786821, 40.015655),
                point3: p(19.546872, 40.015625),
            });
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(28.306923, 40.015655),
                point2: p(35.408344, 36.998797),
                point3: p(35.4082, 33.277344),
            });
            sink.AddLine(p(35.4082, 27.224609));
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(42.000616, 26.337637),
                point2: p(43.912232, 23.738478),
                point3: p(43.912106, 20.800781),
            });
            sink.AddLine(p(43.912106, 10.902344));
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(43.912254, 7.1808903),
                point2: p(36.810832, 4.1640322),
                point3: p(28.050781, 4.1640625),
            });
            sink.EndFigure(D2D1_FIGURE_END_CLOSED);

            // Inner cutout
            sink.BeginFigure(p(13.048828, 23.746094), D2D1_FIGURE_BEGIN_FILLED);
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(15.214154, 26.483512),
                point2: p(21.261611, 28.328179),
                point3: p(28.070312, 28.328125),
            });
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(28.7994, 28.328584),
                point2: p(28.887194, 28.307705),
                point3: p(29.6095, 28.265625),
            });
            sink.AddLine(p(29.6095, 30.1875));
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(29.6095, 32.051461),
                point2: p(25.104365, 33.5625),
                point3: p(19.547, 33.5625),
            });
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(13.989635, 33.5625),
                point2: p(9.4845, 32.051461),
                point3: p(9.4845, 30.1875),
            });
            sink.AddLine(p(9.4845, 26.125));
            sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                point1: p(9.4845, 25.197028),
                point2: p(11.241665, 24.356215),
                point3: p(13.048828, 23.746094),
            });
            sink.EndFigure(D2D1_FIGURE_END_CLOSED);

            sink.Close().ok()?;
            Some(geom)
        }
    }

    fn draw_gold_icon(
        rt: &ID2D1DCRenderTarget,
        geom: Option<&ID2D1PathGeometry>,
        x: f32,
        y: f32,
        size: f32,
        color: D2D1_COLOR_F,
    ) {
        let Some(g) = geom else { return };
        let s = size / 48.0;
        let xform = Matrix3x2 {
            M11: s,
            M12: 0.0,
            M21: 0.0,
            M22: s,
            M31: x,
            M32: y,
        };
        unsafe {
            if let Ok(brush) = rt.CreateSolidColorBrush(&color, None) {
                rt.SetTransform(&xform);
                rt.FillGeometry(g, &brush, None);
                rt.SetTransform(&Matrix3x2::identity());
            }
        }
    }

    fn make_text_format(
        dwrite: &IDWriteFactory,
        size: f32,
        weight: DWRITE_FONT_WEIGHT,
        align: DWRITE_TEXT_ALIGNMENT,
    ) -> Option<IDWriteTextFormat> {
        unsafe {
            let fmt = dwrite
                .CreateTextFormat(
                    w!("Segoe UI"),
                    None,
                    weight,
                    DWRITE_FONT_STYLE_NORMAL,
                    DWRITE_FONT_STRETCH_NORMAL,
                    size,
                    w!("en-us"),
                )
                .ok()?;
            let _ = fmt.SetTextAlignment(align);
            let _ = fmt.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
            let _ = fmt.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
            Some(fmt)
        }
    }

    fn measure_text_width(dwrite: &IDWriteFactory, fmt: &IDWriteTextFormat, text: &str) -> f32 {
        let wide: Vec<u16> = text.encode_utf16().collect();
        if wide.is_empty() {
            return 0.0;
        }
        unsafe {
            if let Ok(layout) = dwrite.CreateTextLayout(&wide, fmt, 2000.0, 200.0) {
                let mut m = Default::default();
                if layout.GetMetrics(&mut m).is_ok() {
                    return m.widthIncludingTrailingWhitespace.ceil();
                }
            }
        }
        (text.len() as f32) * 8.0
    }

    fn draw_text(
        rt: &ID2D1DCRenderTarget,
        fmt: &IDWriteTextFormat,
        text: &str,
        rect: D2D_RECT_F,
        color: D2D1_COLOR_F,
    ) {
        let wide: Vec<u16> = text.encode_utf16().collect();
        if wide.is_empty() {
            return;
        }
        unsafe {
            if let Ok(brush) = rt.CreateSolidColorBrush(&color, None) {
                rt.DrawText(&wide, fmt, &rect, &brush, D2D1_DRAW_TEXT_OPTIONS_NONE, Default::default());
            }
        }
    }

    fn draw_panel_bg(
        rt: &ID2D1DCRenderTarget,
        w: f32,
        h: f32,
        cfg: &OverlayWidgetSettings,
        border_radius: f32,
        interactive: bool,
    ) {
        let alpha = (cfg.opacity.min(100) as f32) / 100.0;
        let rr = D2D1_ROUNDED_RECT {
            rect: D2D_RECT_F {
                left: 0.5,
                top: 0.5,
                right: w - 0.5,
                bottom: h - 0.5,
            },
            radiusX: border_radius,
            radiusY: border_radius,
        };
        unsafe {
            if alpha > 0.01 {
                let bg = parse_hex_color(&cfg.background, alpha);
                if let Ok(brush) = rt.CreateSolidColorBrush(&bg, None) {
                    rt.FillRoundedRectangle(&rr, &brush);
                }
            }
            let border_color = if interactive {
                D2D1_COLOR_F {
                    r: COLOR_ACCENT.r,
                    g: COLOR_ACCENT.g,
                    b: COLOR_ACCENT.b,
                    a: 0.78,
                }
            } else if alpha > 0.01 {
                D2D1_COLOR_F {
                    r: 1.0,
                    g: 1.0,
                    b: 1.0,
                    a: 0.08 * alpha,
                }
            } else {
                D2D1_COLOR_F {
                    r: 0.0,
                    g: 0.0,
                    b: 0.0,
                    a: 0.0,
                }
            };
            if border_color.a > 0.005 {
                if let Ok(brush) = rt.CreateSolidColorBrush(&border_color, None) {
                    rt.DrawRoundedRectangle(&rr, &brush, if interactive { 1.5 } else { 1.0 }, None);
                }
            }
        }
    }

    /// Bake an anti-aliased rounded-corner alpha mask into premultiplied BGRA pixels once.
    fn apply_rounded_corner_mask(bgra: &mut [u8], w: u32, h: u32, radius: f32) {
        let wf = w as f32;
        let hf = h as f32;
        let r = radius.min(wf * 0.5).min(hf * 0.5);
        for y in 0..h {
            let fy = y as f32 + 0.5;
            let dy = if fy < r {
                r - fy
            } else if fy > hf - r {
                fy - (hf - r)
            } else {
                continue;
            };
            for x in 0..w {
                let fx = x as f32 + 0.5;
                let dx = if fx < r {
                    r - fx
                } else if fx > wf - r {
                    fx - (wf - r)
                } else {
                    continue;
                };
                let dist = dx.hypot(dy) - r;
                if dist > 0.5 {
                    let i = ((y * w + x) * 4) as usize;
                    bgra[i] = 0;
                    bgra[i + 1] = 0;
                    bgra[i + 2] = 0;
                    bgra[i + 3] = 0;
                } else if dist > -0.5 {
                    let cov = (0.5 - dist).clamp(0.0, 1.0);
                    let i = ((y * w + x) * 4) as usize;
                    bgra[i] = ((bgra[i] as f32) * cov).round() as u8;
                    bgra[i + 1] = ((bgra[i + 1] as f32) * cov).round() as u8;
                    bgra[i + 2] = ((bgra[i + 2] as f32) * cov).round() as u8;
                    bgra[i + 3] = ((bgra[i + 3] as f32) * cov).round() as u8;
                }
            }
        }
    }

    /// Decode PNG/WebP/JPEG via WIC, downscale to <=64px if oversized, bake rounded mask,
    /// and upload once into a reusable Direct2D bitmap (premultiplied BGRA, zero channel swap).
    fn decode_icon_bitmap(
        wic: &IWICImagingFactory,
        dc_rt: &ID2D1DCRenderTarget,
        bytes: &[u8],
    ) -> Option<ID2D1Bitmap> {
        unsafe {
            let stream = wic.CreateStream().ok()?;
            stream.InitializeFromMemory(bytes).ok()?;
            let decoder = wic
                .CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)
                .ok()?;
            let frame = decoder.GetFrame(0).ok()?;
            let mut w = 0u32;
            let mut h = 0u32;
            frame.GetSize(&mut w, &mut h).ok()?;
            if w == 0 || h == 0 || w > 512 || h > 512 {
                return None;
            }

            let target_w = w.min(64);
            let target_h = h.min(64);
            let conv = wic.CreateFormatConverter().ok()?;
            if target_w != w || target_h != h {
                let scaler = wic.CreateBitmapScaler().ok()?;
                scaler
                    .Initialize(&frame, target_w, target_h, WICBitmapInterpolationModeFant)
                    .ok()?;
                conv.Initialize(
                    &scaler,
                    &GUID_WICPixelFormat32bppPBGRA,
                    WICBitmapDitherTypeNone,
                    None,
                    0.0,
                    WICBitmapPaletteTypeCustom,
                )
                .ok()?;
            } else {
                conv.Initialize(
                    &frame,
                    &GUID_WICPixelFormat32bppPBGRA,
                    WICBitmapDitherTypeNone,
                    None,
                    0.0,
                    WICBitmapPaletteTypeCustom,
                )
                .ok()?;
            }

            let stride = target_w * 4;
            let mut bgra = vec![0u8; (stride * target_h) as usize];
            conv.CopyPixels(std::ptr::null(), stride, &mut bgra).ok()?;

            // Bake rounded corners proportional to 6px on a 52px icon (~11.5% radius)
            let mask_r = (target_w.min(target_h) as f32) * 0.12;
            apply_rounded_corner_mask(&mut bgra, target_w, target_h, mask_r);

            let props = D2D1_BITMAP_PROPERTIES {
                pixelFormat: D2D1_PIXEL_FORMAT {
                    format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                },
                dpiX: 96.0,
                dpiY: 96.0,
            };
            dc_rt
                .CreateBitmap(
                    D2D_SIZE_U {
                        width: target_w,
                        height: target_h,
                    },
                    Some(bgra.as_ptr() as *const _),
                    stride,
                    &props,
                )
                .ok()
        }
    }

    fn draw_icon_box(
        rt: &ID2D1DCRenderTarget,
        icon: Option<&ID2D1Bitmap>,
        x: f32,
        y: f32,
        size: f32,
        opacity: f32,
        border_color: D2D1_COLOR_F,
        border_width: f32,
        radius: f32,
    ) {
        let rect = D2D_RECT_F {
            left: x,
            top: y,
            right: x + size,
            bottom: y + size,
        };
        let rr = D2D1_ROUNDED_RECT {
            rect,
            radiusX: radius,
            radiusY: radius,
        };
        unsafe {
            if let Some(bmp) = icon {
                rt.DrawBitmap(
                    bmp,
                    Some(&rect),
                    opacity,
                    D2D1_BITMAP_INTERPOLATION_MODE_LINEAR,
                    None,
                );
            } else {
                let fill = D2D1_COLOR_F {
                    r: 22.0 / 255.0,
                    g: 27.0 / 255.0,
                    b: 34.0 / 255.0,
                    a: 0.72 * opacity,
                };
                if let Ok(brush) = rt.CreateSolidColorBrush(&fill, None) {
                    rt.FillRoundedRectangle(&rr, &brush);
                }
            }

            if border_color.a > 0.01 {
                if let Ok(brush) = rt.CreateSolidColorBrush(&border_color, None) {
                    rt.DrawRoundedRectangle(&rr, &brush, border_width, None);
                }
            }
        }
    }

    fn render_layered<F>(
        rt: &ID2D1DCRenderTarget,
        hwnd: HWND,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        draw_fn: F,
    ) where
        F: FnOnce(&ID2D1DCRenderTarget),
    {
        if w <= 0 || h <= 0 {
            return;
        }
        unsafe {
            let mem_dc = CreateCompatibleDC(None);
            if mem_dc.is_invalid() {
                return;
            }
            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h, // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            let hbm = CreateDIBSection(mem_dc, &bmi, DIB_RGB_COLORS, &mut bits, None, 0);
            let Ok(hbm) = hbm else {
                let _ = DeleteDC(mem_dc);
                return;
            };
            if bits.is_null() {
                let _ = DeleteObject(hbm);
                let _ = DeleteDC(mem_dc);
                return;
            }
            std::ptr::write_bytes(bits, 0, (w as usize) * (h as usize) * 4);
            let old = SelectObject(mem_dc, hbm);

            let bind_rect = RECT {
                left: 0,
                top: 0,
                right: w,
                bottom: h,
            };
            if rt.BindDC(mem_dc, &bind_rect).is_ok() {
                rt.BeginDraw();
                rt.Clear(Some(&D2D1_COLOR_F {
                    r: 0.0,
                    g: 0.0,
                    b: 0.0,
                    a: 0.0,
                }));
                draw_fn(rt);
                let _ = rt.EndDraw(None, None);
            }

            let pt_dst = POINT { x, y };
            let pt_src = POINT { x: 0, y: 0 };
            let size = SIZE { cx: w, cy: h };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            let _ = UpdateLayeredWindow(
                hwnd,
                None,
                Some(&pt_dst),
                Some(&size),
                mem_dc,
                Some(&pt_src),
                COLORREF(0),
                Some(&blend),
                ULW_ALPHA,
            );

            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                x,
                y,
                w,
                h,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );

            SelectObject(mem_dc, old);
            let _ = DeleteObject(hbm);
            let _ = DeleteDC(mem_dc);
        }
    }

    fn compute_pos(anchor: AnchorRect, pct_x: f64, pct_y: f64, w: i32, h: i32) -> (i32, i32) {
        let raw_x = anchor.x + ((pct_x / 100.0) * (anchor.width as f64)).round() as i32;
        let raw_y = anchor.y + ((pct_y / 100.0) * (anchor.height as f64)).round() as i32;
        let max_x = anchor.x + (anchor.width - w).max(0);
        let max_y = anchor.y + (anchor.height - h).max(0);
        (raw_x.clamp(anchor.x, max_x), raw_y.clamp(anchor.y, max_y))
    }

    fn ensure_window(rt: &mut OverlayRuntime, slot: Slot, click_through: bool) -> Option<HWND> {
        let mut ex = WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
        if click_through {
            ex |= WS_EX_TRANSPARENT;
        }
        if let Some(&hwnd) = rt.windows.get(&slot) {
            unsafe {
                let mut cur = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                if click_through {
                    cur |= WS_EX_TRANSPARENT.0 as isize;
                } else {
                    cur &= !(WS_EX_TRANSPARENT.0 as isize);
                }
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, cur);
            }
            return Some(hwnd);
        }
        unsafe {
            let hinst = GetModuleHandleW(None).ok()?;
            let hwnd = CreateWindowExW(
                ex,
                w!("UrbanNativeOverlayClass"),
                w!(""),
                WS_POPUP,
                0,
                0,
                10,
                10,
                None,
                None,
                hinst,
                None,
            )
            .ok()?;
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, slot as isize);
            rt.windows.insert(slot, hwnd);
            Some(hwnd)
        }
    }

    fn hide_slot(rt: &mut OverlayRuntime, slot: Slot) {
        rt.last_hashes.remove(&slot);
        if let Some(&hwnd) = rt.windows.get(&slot) {
            unsafe {
                let _ = ShowWindow(hwnd, SW_HIDE);
            }
        }
    }

    fn destroy_all_windows(rt: &mut OverlayRuntime) {
        rt.dragging = None;
        rt.last_hashes.clear();
        for (_, hwnd) in rt.windows.drain() {
            unsafe {
                let _ = DestroyWindow(hwnd);
            }
        }
        rt.sizes.clear();
    }

    fn hash_widget_cfg(h: &mut DefaultHasher, cfg: &OverlayWidgetSettings) {
        cfg.enabled.hash(h);
        cfg.x.to_bits().hash(h);
        cfg.y.to_bits().hash(h);
        cfg.background.hash(h);
        cfg.opacity.hash(h);
        cfg.show_alternatives.hash(h);
        cfg.font_size.hash(h);
        matches!(cfg.layout, Some(OverlayBuildLayout::Vertical)).hash(h);
    }

    fn hash_anchor(h: &mut DefaultHasher, a: AnchorRect) {
        a.x.hash(h);
        a.y.hash(h);
        a.width.hash(h);
        a.height.hash(h);
    }

    fn draw_skill_widget(
        rt: &mut OverlayRuntime,
        cfg: &OverlayWidgetSettings,
        hud: &OverlayHudPayload,
        show_title: bool,
        border_radius: f32,
        interactive: bool,
    ) {
        if !cfg.enabled {
            hide_slot(rt, Slot::Skill);
            return;
        }
        let mut hsh = DefaultHasher::new();
        hash_anchor(&mut hsh, rt.anchor);
        hash_widget_cfg(&mut hsh, cfg);
        show_title.hash(&mut hsh);
        border_radius.to_bits().hash(&mut hsh);
        interactive.hash(&mut hsh);
        hud.skill.last.hash(&mut hsh);
        hud.skill.current.hash(&mut hsh);
        hud.skill.next.hash(&mut hsh);
        for l in [&hud.skill.last, &hud.skill.current, &hud.skill.next] {
            let url = l.as_deref().and_then(|s| hud.icon_urls.get(&format!("skill:{s}")));
            url.hash(&mut hsh);
            url.map(|u| rt.icon_bitmaps.contains_key(u)).hash(&mut hsh);
        }
        let fp = hsh.finish();
        if rt.last_hashes.get(&Slot::Skill) == Some(&fp) && rt.windows.contains_key(&Slot::Skill) {
            return;
        }
        rt.last_hashes.insert(Slot::Skill, fp);
        let pad_x = 12.0f32;
        let pad_y = 9.0f32;
        let title_h = if show_title { 16.0f32 } else { 0.0 };
        let side = 36.0f32;
        let main = 52.0f32;
        let gap = 9.0f32;
        let w = (pad_x * 2.0 + side + gap + main + gap + side).ceil() as i32;
        let h = (pad_y * 2.0 + title_h + main).ceil() as i32;
        rt.sizes.insert(Slot::Skill, (w, h));

        let Some(hwnd) = ensure_window(rt, Slot::Skill, !interactive) else {
            return;
        };
        let (wx, wy) = compute_pos(rt.anchor, cfg.x, cfg.y, w, h);

        let title_fmt = make_text_format(
            &rt.dwrite,
            10.5,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );
        let key_fmt = make_text_format(
            &rt.dwrite,
            11.0,
            DWRITE_FONT_WEIGHT_BOLD,
            DWRITE_TEXT_ALIGNMENT_CENTER,
        );
        let letter_fmt = make_text_format(
            &rt.dwrite,
            16.0,
            DWRITE_FONT_WEIGHT_BOLD,
            DWRITE_TEXT_ALIGNMENT_CENTER,
        );

        let icon_for = |letter: &Option<String>| -> Option<&ID2D1Bitmap> {
            let l = letter.as_deref()?;
            let url = hud.icon_urls.get(&format!("skill:{l}"))?;
            rt.icon_bitmaps.get(url)
        };
        let i_last = icon_for(&hud.skill.last);
        let i_curr = icon_for(&hud.skill.current);
        let i_next = icon_for(&hud.skill.next);

        let dc_rt = rt.dc_rt.clone();
        render_layered(&dc_rt, hwnd, wx, wy, w, h, |d| {
            draw_panel_bg(d, w as f32, h as f32, cfg, border_radius, interactive);
            if show_title {
                if let Some(tf) = &title_fmt {
                    draw_text(
                        d,
                        tf,
                        "ABILITY ORDER",
                        D2D_RECT_F {
                            left: pad_x,
                            top: pad_y - 2.0,
                            right: w as f32 - pad_x,
                            bottom: pad_y + 13.0,
                        },
                        COLOR_MUTED,
                    );
                }
            }

            let slots: [(&Option<String>, Option<&ID2D1Bitmap>, f32, bool); 3] = [
                (&hud.skill.last, i_last, side, true),
                (&hud.skill.current, i_curr, main, false),
                (&hud.skill.next, i_next, side, true),
            ];
            let mut cx = pad_x;
            let row_top = pad_y + title_h;
            for (letter, icon, sz, dim) in slots {
                let cy = row_top + (main - sz) * 0.5;
                let border = if letter.is_none() {
                    D2D1_COLOR_F {
                        r: 42.0 / 255.0,
                        g: 51.0 / 255.0,
                        b: 68.0 / 255.0,
                        a: 0.45,
                    }
                } else {
                    COLOR_TRANSPARENT
                };
                let opacity = if letter.is_none() {
                    0.35
                } else if dim {
                    0.72
                } else {
                    1.0
                };
                draw_icon_box(d, icon, cx, cy, sz, opacity, border, 1.0, 6.0);
                if let Some(l) = letter {
                    if icon.is_none() {
                        if let Some(lf) = &letter_fmt {
                            draw_text(
                                d,
                                lf,
                                l,
                                D2D_RECT_F {
                                    left: cx,
                                    top: cy,
                                    right: cx + sz,
                                    bottom: cy + sz,
                                },
                                COLOR_TEXT,
                            );
                        }
                    }
                    // Corner key badge (bottom-right)
                    let kw = 16.0f32;
                    let kh = 15.0f32;
                    let kr = D2D1_ROUNDED_RECT {
                        rect: D2D_RECT_F {
                            left: cx + sz - kw + 2.0,
                            top: cy + sz - kh + 2.0,
                            right: cx + sz + 2.0,
                            bottom: cy + sz + 2.0,
                        },
                        radiusX: 3.0,
                        radiusY: 3.0,
                    };
                    let badge_border = D2D1_COLOR_F {
                        r: 42.0 / 255.0,
                        g: 51.0 / 255.0,
                        b: 68.0 / 255.0,
                        a: 0.9,
                    };
                    unsafe {
                        let kbg = D2D1_COLOR_F {
                            r: 14.0 / 255.0,
                            g: 17.0 / 255.0,
                            b: 22.0 / 255.0,
                            a: 0.95,
                        };
                        if let Ok(b) = d.CreateSolidColorBrush(&kbg, None) {
                            d.FillRoundedRectangle(&kr, &b);
                        }
                        if let Ok(b) = d.CreateSolidColorBrush(&badge_border, None) {
                            d.DrawRoundedRectangle(&kr, &b, 1.0, None);
                        }
                    }
                    if let Some(kf) = &key_fmt {
                        draw_text(d, kf, l, kr.rect, COLOR_TEXT);
                    }
                }
                cx += sz + gap;
            }
        });
    }

    fn draw_build_widget(
        rt: &mut OverlayRuntime,
        cfg: &OverlayWidgetSettings,
        hud: &OverlayHudPayload,
        show_title: bool,
        border_radius: f32,
        interactive: bool,
    ) {
        if !cfg.enabled {
            hide_slot(rt, Slot::Build);
            return;
        }
        let mut hsh = DefaultHasher::new();
        hash_anchor(&mut hsh, rt.anchor);
        hash_widget_cfg(&mut hsh, cfg);
        show_title.hash(&mut hsh);
        border_radius.to_bits().hash(&mut hsh);
        interactive.hash(&mut hsh);
        hud.build.next_index.hash(&mut hsh);
        hud.build.off_path.hash(&mut hsh);
        for st in &hud.build.steps {
            st.primary_ids.hash(&mut hsh);
            st.alt_ids.hash(&mut hsh);
            for id in st.primary_ids.iter().chain(st.alt_ids.iter()) {
                if *id > 0 {
                    let url = hud.icon_urls.get(&format!("item:{id}"));
                    url.map(|u| rt.icon_bitmaps.contains_key(u)).hash(&mut hsh);
                }
            }
        }
        let fp = hsh.finish();
        if rt.last_hashes.get(&Slot::Build) == Some(&fp) && rt.windows.contains_key(&Slot::Build) {
            return;
        }
        rt.last_hashes.insert(Slot::Build, fp);
        let vertical = matches!(cfg.layout, Some(OverlayBuildLayout::Vertical));
        let show_alts = cfg.show_alternatives.unwrap_or(true);
        let steps = &hud.build.steps;
        let complete = !steps.is_empty() && hud.build.next_index >= steps.len();
        let focus = if complete {
            steps.len().saturating_sub(1)
        } else {
            hud.build.next_index
        };

        let last_step = if focus > 0 { steps.get(focus - 1) } else { None };
        let curr_step = steps.get(focus);
        let next_step = if !complete { steps.get(focus + 1) } else { None };
        let next2_step = if !complete { steps.get(focus + 2) } else { None };

        let pad_x = 12.0f32;
        let pad_y = 9.0f32;
        let title_h = if show_title { 16.0f32 } else { 0.0 };
        let side = 36.0f32;
        let main = 52.0f32;
        let alt_sz = 22.0f32;
        let alt_gap = 4.0f32;
        let gap = 9.0f32;

        let slot_w = |s: Option<&OverlayBuildStep>, primary_sz: f32| -> f32 {
            let extra_pots = s
                .map(|st| st.primary_ids.iter().filter(|&&id| id > 0).count().saturating_sub(1))
                .unwrap_or(0);
            let pot_sz = (primary_sz * 0.55).round().max(18.0);
            let prim_w = primary_sz + (extra_pots as f32) * (pot_sz + 3.0);
            if !vertical && show_alts {
                prim_w.max(alt_sz * 2.0 + alt_gap)
            } else if vertical && show_alts {
                prim_w + 6.0 + alt_sz * 2.0 + alt_gap
            } else {
                prim_w
            }
        };

        let tiers: [(Option<&OverlayBuildStep>, f32, bool, bool, bool); 4] = [
            (last_step, side, true, false, false),
            (curr_step, main, complete, !complete, false),
            (next_step, side, false, false, true),
            (next2_step, side, false, false, true),
        ];

        let (w, h) = if steps.is_empty() {
            (116i32, (pad_y * 2.0 + title_h + 24.0).ceil() as i32)
        } else if !vertical {
            let total_w: f32 = tiers
                .iter()
                .map(|(s, sz, ..)| slot_w(*s, *sz))
                .sum::<f32>()
                + gap * 3.0;
            let alts_h = if show_alts { alt_sz + 5.0 } else { 0.0 };
            (
                (pad_x * 2.0 + total_w).ceil() as i32,
                (pad_y * 2.0 + title_h + alts_h + main).ceil() as i32,
            )
        } else {
            let max_w: f32 = tiers
                .iter()
                .map(|(s, sz, ..)| slot_w(*s, *sz))
                .fold(0.0f32, f32::max);
            let total_h: f32 = tiers.iter().map(|(_, sz, ..)| *sz).sum::<f32>() + gap * 3.0;
            (
                (pad_x * 2.0 + max_w).ceil() as i32,
                (pad_y * 2.0 + title_h + total_h).ceil() as i32,
            )
        };
        rt.sizes.insert(Slot::Build, (w, h));

        let Some(hwnd) = ensure_window(rt, Slot::Build, !interactive) else {
            return;
        };
        let (wx, wy) = compute_pos(rt.anchor, cfg.x, cfg.y, w, h);

        let title_fmt = make_text_format(
            &rt.dwrite,
            10.5,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );
        let muted_fmt = make_text_format(
            &rt.dwrite,
            12.0,
            DWRITE_FONT_WEIGHT_MEDIUM,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );

        let title_text = if hud.build.off_path {
            "ITEM BUILD - diff"
        } else {
            "ITEM BUILD"
        };

        let dc_rt = rt.dc_rt.clone();
        let icon_urls = &hud.icon_urls;
        let decoded = &rt.icon_bitmaps;

        render_layered(&dc_rt, hwnd, wx, wy, w, h, |d| {
            draw_panel_bg(d, w as f32, h as f32, cfg, border_radius, interactive);
            if show_title {
                if let Some(tf) = &title_fmt {
                    draw_text(
                        d,
                        tf,
                        title_text,
                        D2D_RECT_F {
                            left: pad_x,
                            top: pad_y - 2.0,
                            right: w as f32 - pad_x,
                            bottom: pad_y + 13.0,
                        },
                        COLOR_MUTED,
                    );
                }
            }

            if steps.is_empty() {
                if let Some(mf) = &muted_fmt {
                    draw_text(
                        d,
                        mf,
                        "No build",
                        D2D_RECT_F {
                            left: pad_x,
                            top: pad_y + title_h,
                            right: w as f32 - pad_x,
                            bottom: h as f32 - pad_y,
                        },
                        COLOR_MUTED,
                    );
                }
                return;
            }

            let lookup = |item_id: u32| -> Option<&ID2D1Bitmap> {
                let url = icon_urls.get(&format!("item:{item_id}"))?;
                decoded.get(url)
            };

            let alts_h = if !vertical && show_alts {
                alt_sz + 5.0
            } else {
                0.0
            };
            let mut cursor_x = pad_x;
            let mut cursor_y = pad_y + title_h;

            for (step, primary_sz, owned, _is_current, is_dim) in tiers {
                let sw = slot_w(step, primary_sz);
                let primary_ids: Vec<u32> = step
                    .map(|s| s.primary_ids.iter().copied().filter(|&id| id > 0).collect())
                    .unwrap_or_default();
                let alt_ids: Vec<u32> = if complete {
                    Vec::new()
                } else {
                    step.map(|s| s.alt_ids.iter().copied().filter(|&id| id > 0).take(2).collect())
                        .unwrap_or_default()
                };

                let (px, py) = if !vertical {
                    let pot_sz = (primary_sz * 0.55).round().max(18.0);
                    let prim_w = primary_sz
                        + (primary_ids.len().saturating_sub(1) as f32) * (pot_sz + 3.0);
                    (
                        cursor_x + (sw - prim_w) * 0.5,
                        pad_y + title_h + alts_h + (main - primary_sz) * 0.5,
                    )
                } else {
                    (cursor_x, cursor_y)
                };

                // Alts
                if show_alts && !alt_ids.is_empty() {
                    let (ax0, ay0) = if !vertical {
                        let alts_w = alt_sz * 2.0 + alt_gap;
                        (cursor_x + (sw - alts_w) * 0.5, pad_y + title_h)
                    } else {
                        let pot_sz = (primary_sz * 0.55).round().max(18.0);
                        let prim_w = primary_sz
                            + (primary_ids.len().saturating_sub(1) as f32) * (pot_sz + 3.0);
                        (
                            px + prim_w + 6.0,
                            py + (primary_sz - alt_sz) * 0.5,
                        )
                    };
                    for (ai, &alt_id) in alt_ids.iter().enumerate() {
                        draw_icon_box(
                            d,
                            lookup(alt_id),
                            ax0 + (ai as f32) * (alt_sz + alt_gap),
                            ay0,
                            alt_sz,
                            0.85,
                            COLOR_TRANSPARENT,
                            0.0,
                            4.0,
                        );
                    }
                }

                // Primary icon(s)
                if primary_ids.is_empty() {
                    draw_icon_box(
                        d,
                        None,
                        px,
                        py,
                        primary_sz,
                        0.32,
                        D2D1_COLOR_F {
                            r: 42.0 / 255.0,
                            g: 51.0 / 255.0,
                            b: 68.0 / 255.0,
                            a: 0.45,
                        },
                        1.0,
                        6.0,
                    );
                } else {
                    let pot_sz = (primary_sz * 0.55).round().max(18.0);
                    let mut ix = px;
                    for (pi, &item_id) in primary_ids.iter().enumerate() {
                        let sz = if pi == 0 { primary_sz } else { pot_sz };
                        let iy = py + (primary_sz - sz);
                        let opacity = if owned {
                            0.65
                        } else if is_dim {
                            0.72
                        } else {
                            1.0
                        };
                        draw_icon_box(
                            d,
                            lookup(item_id),
                            ix,
                            iy,
                            sz,
                            opacity,
                            COLOR_TRANSPARENT,
                            0.0,
                            6.0,
                        );
                        ix += sz + 3.0;
                    }
                }

                if !vertical {
                    cursor_x += sw + gap;
                } else {
                    cursor_y += primary_sz + gap;
                }
            }
        });
    }

    fn draw_gold_widget(
        rt: &mut OverlayRuntime,
        cfg: &OverlayWidgetSettings,
        hud: &OverlayHudPayload,
        show_title: bool,
        border_radius: f32,
        interactive: bool,
    ) {
        if !cfg.enabled {
            hide_slot(rt, Slot::Gold);
            return;
        }
        let mut hsh = DefaultHasher::new();
        hash_anchor(&mut hsh, rt.anchor);
        hash_widget_cfg(&mut hsh, cfg);
        show_title.hash(&mut hsh);
        border_radius.to_bits().hash(&mut hsh);
        interactive.hash(&mut hsh);
        hud.team_diff.hash(&mut hsh);
        for lane in &hud.lanes {
            lane.role.hash(&mut hsh);
            lane.diff.hash(&mut hsh);
        }
        let fp = hsh.finish();
        if rt.last_hashes.get(&Slot::Gold) == Some(&fp) && rt.windows.contains_key(&Slot::Gold) {
            return;
        }
        rt.last_hashes.insert(Slot::Gold, fp);
        let fs = cfg.font_size.unwrap_or(16).clamp(11, 28) as f32;
        let pad_x = 12.0f32;
        let pad_y = 9.0f32;
        let title_h = if show_title { 16.0f32 } else { 0.0 };
        let team_h = (fs * 1.45).ceil();
        let row_h = (fs * 1.25).ceil();
        let lanes_count = hud.lanes.len();
        let w = (pad_x * 2.0 + (fs * 8.6).max(130.0)).ceil() as i32;
        let h = (pad_y * 2.0 + title_h + team_h + 6.0 + (lanes_count as f32) * row_h).ceil() as i32;
        rt.sizes.insert(Slot::Gold, (w, h));

        let Some(hwnd) = ensure_window(rt, Slot::Gold, !interactive) else {
            return;
        };
        let (wx, wy) = compute_pos(rt.anchor, cfg.x, cfg.y, w, h);

        let title_fmt = make_text_format(
            &rt.dwrite,
            10.5,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );
        let team_fmt = make_text_format(
            &rt.dwrite,
            fs * 1.15,
            DWRITE_FONT_WEIGHT_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );
        let role_fmt = make_text_format(
            &rt.dwrite,
            fs * 0.78,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );
        let diff_fmt = make_text_format(
            &rt.dwrite,
            fs * 0.92,
            DWRITE_FONT_WEIGHT_BOLD,
            DWRITE_TEXT_ALIGNMENT_TRAILING,
        );

        let team_label = if hud.team_diff == 0 {
            "0".to_string()
        } else if hud.team_diff > 0 {
            format!("+{}", hud.team_diff)
        } else {
            format!("{}", hud.team_diff)
        };
        let team_color = if hud.team_diff < 0 {
            COLOR_DANGER
        } else {
            COLOR_ACCENT
        };
        let team_icon_sz = (fs * 0.88).max(12.0);
        let team_icon_gap = (fs * 0.24).max(3.0);
        let team_text_w = team_fmt
            .as_ref()
            .map(|f| measure_text_width(&rt.dwrite, f, &team_label))
            .unwrap_or(42.0);
        let row_icon_sz = (fs * 0.76).max(10.0);
        let row_icon_gap = (fs * 0.2).max(3.0);

        let dc_rt = rt.dc_rt.clone();
        let gold_geom = rt.gold_geom.clone();
        render_layered(&dc_rt, hwnd, wx, wy, w, h, |d| {
            draw_panel_bg(d, w as f32, h as f32, cfg, border_radius, interactive);
            if show_title {
                if let Some(tf) = &title_fmt {
                    draw_text(
                        d,
                        tf,
                        "GOLD LEADS",
                        D2D_RECT_F {
                            left: pad_x,
                            top: pad_y - 2.0,
                            right: w as f32 - pad_x,
                            bottom: pad_y + 13.0,
                        },
                        COLOR_MUTED,
                    );
                }
            }
            let y0 = pad_y + title_h;
            let total_team_w = team_text_w + team_icon_gap + team_icon_sz;
            let team_x = ((w as f32 - total_team_w) * 0.5).max(pad_x);
            if let Some(tf) = &team_fmt {
                draw_text(
                    d,
                    tf,
                    &team_label,
                    D2D_RECT_F {
                        left: team_x,
                        top: y0,
                        right: team_x + team_text_w + 4.0,
                        bottom: y0 + team_h,
                    },
                    team_color,
                );
            }
            draw_gold_icon(
                d,
                gold_geom.as_ref(),
                team_x + team_text_w + team_icon_gap,
                y0 + (team_h - team_icon_sz) * 0.5,
                team_icon_sz,
                team_color,
            );
            let mut ry = y0 + team_h + 6.0;
            for lane in &hud.lanes {
                let r_short: String = lane.role.chars().take(3).collect();
                let d_txt = if lane.diff == 0 {
                    "0".to_string()
                } else if lane.diff > 0 {
                    format!("+{}", lane.diff)
                } else {
                    format!("{}", lane.diff)
                };
                let d_col = if lane.diff < 0 {
                    COLOR_DANGER
                } else {
                    COLOR_ACCENT
                };
                if let Some(rf) = &role_fmt {
                    draw_text(
                        d,
                        rf,
                        &r_short,
                        D2D_RECT_F {
                            left: pad_x,
                            top: ry,
                            right: pad_x + 48.0,
                            bottom: ry + row_h,
                        },
                        COLOR_MUTED,
                    );
                }
                let icon_x = w as f32 - pad_x - row_icon_sz;
                if let Some(df) = &diff_fmt {
                    draw_text(
                        d,
                        df,
                        &d_txt,
                        D2D_RECT_F {
                            left: pad_x + 36.0,
                            top: ry,
                            right: icon_x - row_icon_gap,
                            bottom: ry + row_h,
                        },
                        d_col,
                    );
                }
                draw_gold_icon(
                    d,
                    gold_geom.as_ref(),
                    icon_x,
                    ry + (row_h - row_icon_sz) * 0.5,
                    row_icon_sz,
                    d_col,
                );
                ry += row_h;
            }
        });
    }

    fn draw_stacks_widget(
        rt: &mut OverlayRuntime,
        cfg: &OverlayWidgetSettings,
        hud: &OverlayHudPayload,
        show_title: bool,
        border_radius: f32,
        interactive: bool,
    ) {
        if !cfg.enabled || !hud.stacks.active || hud.stacks.key.is_none() {
            hide_slot(rt, Slot::Stacks);
            return;
        }
        let mut hsh = DefaultHasher::new();
        hash_anchor(&mut hsh, rt.anchor);
        hash_widget_cfg(&mut hsh, cfg);
        show_title.hash(&mut hsh);
        border_radius.to_bits().hash(&mut hsh);
        interactive.hash(&mut hsh);
        hud.stacks.key.hash(&mut hsh);
        hud.stacks.mode.hash(&mut hsh);
        hud.stacks.unit.hash(&mut hsh);
        hud.stacks.current_stacks.map(f64::to_bits).hash(&mut hsh);
        hud.stacks.goal_now.to_bits().hash(&mut hsh);
        hud.stacks.target_goal.to_bits().hash(&mut hsh);
        hud.stacks.pace_delta.map(f64::to_bits).hash(&mut hsh);
        hud.stacks.stacks_per_min.map(f64::to_bits).hash(&mut hsh);
        hud.stacks.eta_label.hash(&mut hsh);
        hud.stacks.goal_at_label.hash(&mut hsh);
        let fp = hsh.finish();
        if rt.last_hashes.get(&Slot::Stacks) == Some(&fp) && rt.windows.contains_key(&Slot::Stacks) {
            return;
        }
        rt.last_hashes.insert(Slot::Stacks, fp);
        let s = &hud.stacks;
        let fs = cfg.font_size.unwrap_or(16).clamp(11, 28) as f32;
        let pad_x = 12.0f32;
        let pad_y = 9.0f32;
        let title_h = if show_title { 16.0f32 } else { 0.0 };

        let is_live = s.mode.as_deref() == Some("live");
        let main_line = if is_live {
            let cur = s
                .current_stacks
                .map(|v| format!("{}", v.round() as i64))
                .unwrap_or_else(|| "-".to_string());
            format!("{cur} {} / {}", s.unit, s.target_goal.round() as i64)
        } else {
            format!("{} {}", s.goal_now.round() as i64, s.unit)
        };
        let meta_line = if is_live {
            let mut parts: Vec<String> = Vec::new();
            if let Some(delta) = s.pace_delta {
                let d = delta.round() as i64;
                parts.push(if d > 0 {
                    format!("+{d}")
                } else {
                    format!("{d}")
                });
            }
            if let Some(rpm) = s.stacks_per_min {
                parts.push(format!("{rpm:.1}/m"));
            }
            if !s.eta_label.is_empty() {
                parts.push(format!("ETA {}", s.eta_label));
            }
            parts.join(" | ")
        } else {
            s.goal_at_label
                .clone()
                .unwrap_or_else(|| format!("Goal @ {}", s.eta_label))
        };
        let curve_line = if is_live {
            format!("curve {}", s.goal_now.round() as i64)
        } else {
            format!("next {} | {}", s.target_goal.round() as i64, s.eta_label)
        };

        let title_fmt = make_text_format(
            &rt.dwrite,
            10.5,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );
        let main_fmt = make_text_format(
            &rt.dwrite,
            fs * 1.1,
            DWRITE_FONT_WEIGHT_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );
        let sub_fmt = make_text_format(
            &rt.dwrite,
            fs * 0.82,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
        );

        let w_main = main_fmt
            .as_ref()
            .map(|f| measure_text_width(&rt.dwrite, f, &main_line))
            .unwrap_or(110.0);
        let w_meta = sub_fmt
            .as_ref()
            .map(|f| measure_text_width(&rt.dwrite, f, &meta_line))
            .unwrap_or(110.0);
        let w_curve = sub_fmt
            .as_ref()
            .map(|f| measure_text_width(&rt.dwrite, f, &curve_line))
            .unwrap_or(90.0);

        let content_w = w_main.max(w_meta).max(w_curve).max(115.0);
        let main_h = (fs * 1.4).ceil();
        let sub_h = (fs * 1.15).ceil();
        let w = (pad_x * 2.0 + content_w + 4.0).ceil() as i32;
        let h = (pad_y * 2.0 + title_h + main_h + sub_h * 2.0 + 4.0).ceil() as i32;
        rt.sizes.insert(Slot::Stacks, (w, h));

        let Some(hwnd) = ensure_window(rt, Slot::Stacks, !interactive) else {
            return;
        };
        let (wx, wy) = compute_pos(rt.anchor, cfg.x, cfg.y, w, h);

        let meta_color = match s.pace_delta {
            Some(d) if d > 0.0 => COLOR_ACCENT,
            Some(d) if d < 0.0 => COLOR_DANGER,
            _ => COLOR_MUTED,
        };

        let dc_rt = rt.dc_rt.clone();
        render_layered(&dc_rt, hwnd, wx, wy, w, h, |d| {
            draw_panel_bg(d, w as f32, h as f32, cfg, border_radius, interactive);
            if show_title {
                if let Some(tf) = &title_fmt {
                    draw_text(
                        d,
                        tf,
                        "STACK PACE",
                        D2D_RECT_F {
                            left: pad_x,
                            top: pad_y - 2.0,
                            right: w as f32 - pad_x,
                            bottom: pad_y + 13.0,
                        },
                        COLOR_MUTED,
                    );
                }
            }
            let y0 = pad_y + title_h;
            if let Some(mf) = &main_fmt {
                draw_text(
                    d,
                    mf,
                    &main_line,
                    D2D_RECT_F {
                        left: pad_x,
                        top: y0,
                        right: w as f32 - pad_x,
                        bottom: y0 + main_h,
                    },
                    COLOR_TEXT,
                );
            }
            if let Some(sf) = &sub_fmt {
                draw_text(
                    d,
                    sf,
                    &meta_line,
                    D2D_RECT_F {
                        left: pad_x,
                        top: y0 + main_h + 2.0,
                        right: w as f32 - pad_x,
                        bottom: y0 + main_h + sub_h + 2.0,
                    },
                    meta_color,
                );
                draw_text(
                    d,
                    sf,
                    &curve_line,
                    D2D_RECT_F {
                        left: pad_x,
                        top: y0 + main_h + sub_h + 4.0,
                        right: w as f32 - pad_x,
                        bottom: y0 + main_h + sub_h * 2.0 + 4.0,
                    },
                    COLOR_MUTED,
                );
            }
        });
    }

    fn draw_control_bar(rt: &mut OverlayRuntime, interactive: bool) {
        if !interactive {
            hide_slot(rt, Slot::ControlBar);
            return;
        }
        let mut hsh = DefaultHasher::new();
        hash_anchor(&mut hsh, rt.anchor);
        let fp = hsh.finish();
        if rt.last_hashes.get(&Slot::ControlBar) == Some(&fp)
            && rt.windows.contains_key(&Slot::ControlBar)
        {
            return;
        }
        rt.last_hashes.insert(Slot::ControlBar, fp);
        let w = 286i32;
        let h = 34i32;
        rt.sizes.insert(Slot::ControlBar, (w, h));
        let Some(hwnd) = ensure_window(rt, Slot::ControlBar, false) else {
            return;
        };
        let wx = rt.anchor.x + (rt.anchor.width - w) / 2;
        let wy = rt.anchor.y + 14;

        let fmt = make_text_format(
            &rt.dwrite,
            12.5,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_CENTER,
        );
        let dc_rt = rt.dc_rt.clone();
        render_layered(&dc_rt, hwnd, wx, wy, w, h, |d| {
            let rr = D2D1_ROUNDED_RECT {
                rect: D2D_RECT_F {
                    left: 0.5,
                    top: 0.5,
                    right: w as f32 - 0.5,
                    bottom: h as f32 - 0.5,
                },
                radiusX: 10.0,
                radiusY: 10.0,
            };
            unsafe {
                let bg = D2D1_COLOR_F {
                    r: 14.0 / 255.0,
                    g: 17.0 / 255.0,
                    b: 22.0 / 255.0,
                    a: 0.92,
                };
                if let Ok(b) = d.CreateSolidColorBrush(&bg, None) {
                    d.FillRoundedRectangle(&rr, &b);
                }
                if let Ok(b) = d.CreateSolidColorBrush(&COLOR_ACCENT, None) {
                    d.DrawRoundedRectangle(&rr, &b, 1.5, None);
                }
            }
            if let Some(f) = &fmt {
                draw_text(
                    d,
                    f,
                    "Drag widgets to reposition  |  Click here: Done",
                    D2D_RECT_F {
                        left: 8.0,
                        top: 0.0,
                        right: w as f32 - 8.0,
                        bottom: h as f32,
                    },
                    COLOR_ACCENT,
                );
            }
        });
    }

    fn sync_all(rt: &mut OverlayRuntime) {
        let Some(m) = OVERLAY.get() else { return };
        let (desired, visible, anchor, settings, hud, raw_to_decode) = {
            let Ok(mut g) = m.lock() else { return };
            // Drain pending PNG bytes immediately so compressed bytes aren't retained in RAM.
            let pending: Vec<(String, Vec<u8>)> = g.pending_icons.drain().collect();
            (
                g.desired,
                g.anchor_visible,
                g.anchor,
                g.settings.clone(),
                g.hud.clone(),
                pending,
            )
        };

        if !desired {
            destroy_all_windows(rt);
            return;
        }

        if !visible {
            for slot in [
                Slot::Skill,
                Slot::Build,
                Slot::Gold,
                Slot::Stacks,
                Slot::ControlBar,
            ] {
                hide_slot(rt, slot);
            }
            return;
        }

        // Decode newly downloaded icons once via WIC -> pre-scale <=64px -> rounded mask -> ID2D1Bitmap
        if rt.icon_bitmaps.len() >= 96 && !raw_to_decode.is_empty() {
            rt.icon_bitmaps.clear();
        }
        for (url, bytes) in raw_to_decode {
            if let Some(bmp) = decode_icon_bitmap(&rt.wic, &rt.dc_rt, &bytes) {
                rt.icon_bitmaps.insert(url, bmp);
            }
        }

        rt.anchor = anchor.unwrap_or_else(primary_monitor_rect);
        let interactive = matches!(settings.interaction_mode, InteractionMode::Interactive);
        rt.interactive = interactive;

        let show_widgets = hud.in_game || hud.preview;
        if !show_widgets {
            for slot in [Slot::Skill, Slot::Build, Slot::Gold, Slot::Stacks] {
                hide_slot(rt, slot);
            }
            draw_control_bar(rt, interactive);
            return;
        }

        let br = settings.border_radius.min(24) as f32;
        draw_skill_widget(rt, &settings.widgets.skill, &hud, settings.show_titles, br, interactive);
        draw_build_widget(rt, &settings.widgets.build, &hud, settings.show_titles, br, interactive);
        draw_gold_widget(rt, &settings.widgets.gold, &hud, settings.show_titles, br, interactive);
        draw_stacks_widget(rt, &settings.widgets.stacks, &hud, settings.show_titles, br, interactive);
        draw_control_bar(rt, interactive);
    }

    fn finish_drag(rt: &mut OverlayRuntime, slot: Slot, final_x: i32, final_y: i32) {
        let vw = rt.anchor.width.max(1) as f64;
        let vh = rt.anchor.height.max(1) as f64;
        let pct_x = (((final_x - rt.anchor.x) as f64) / vw * 100.0).clamp(0.0, 100.0);
        let pct_y = (((final_y - rt.anchor.y) as f64) / vh * 100.0).clamp(0.0, 100.0);
        let pct_x = (pct_x * 10.0).round() / 10.0;
        let pct_y = (pct_y * 10.0).round() / 10.0;

        let Some(m) = OVERLAY.get() else { return };
        let (app, next_settings) = {
            let Ok(mut g) = m.lock() else { return };
            match slot {
                Slot::Skill => {
                    g.settings.widgets.skill.x = pct_x;
                    g.settings.widgets.skill.y = pct_y;
                }
                Slot::Build => {
                    g.settings.widgets.build.x = pct_x;
                    g.settings.widgets.build.y = pct_y;
                }
                Slot::Gold => {
                    g.settings.widgets.gold.x = pct_x;
                    g.settings.widgets.gold.y = pct_y;
                }
                Slot::Stacks => {
                    g.settings.widgets.stacks.x = pct_x;
                    g.settings.widgets.stacks.y = pct_y;
                }
                Slot::ControlBar => return,
            }
            (g.app.clone(), g.settings.clone())
        };
        persist_settings_async(app, next_settings, false);
    }

    fn exit_interactive(rt: &mut OverlayRuntime) {
        let Some(m) = OVERLAY.get() else { return };
        let (app, next_settings, should_hide) = {
            let Ok(mut g) = m.lock() else { return };
            g.settings.interaction_mode = InteractionMode::ClickThrough;
            g.hud.preview = false;
            let hide_now = !g.hud.in_game || !g.settings.enabled;
            if hide_now {
                g.desired = false;
                g.anchor_visible = false;
            }
            (g.app.clone(), g.settings.clone(), hide_now)
        };
        if should_hide {
            crate::services::window_tracker::set_overlay_desired(false, false);
        } else {
            crate::services::window_tracker::set_overlay_desired(true, false);
        }
        persist_settings_async(app, next_settings, true);
        sync_all(rt);
    }

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        let slot = Slot::from_isize(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        match msg {
            WM_NCHITTEST => LRESULT(HTCLIENT as isize),
            WM_SETCURSOR => {
                let is_bar = matches!(slot, Some(Slot::ControlBar));
                if let Ok(cur) = LoadCursorW(None, if is_bar { IDC_HAND } else { IDC_SIZEALL }) {
                    SetCursor(cur);
                    return LRESULT(1);
                }
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            WM_LBUTTONDOWN => {
                if let Some(s) = slot {
                    RUNTIME.with(|cell| {
                        let mut b = cell.borrow_mut();
                        let Some(rt) = b.as_mut() else { return };
                        if !rt.interactive {
                            return;
                        }
                        if s == Slot::ControlBar {
                            exit_interactive(rt);
                            return;
                        }
                        let mut cur = POINT::default();
                        let mut rect = RECT::default();
                        if GetCursorPos(&mut cur).is_ok() && GetWindowRect(hwnd, &mut rect).is_ok() {
                            rt.dragging = Some(Dragging {
                                slot: s,
                                start_cursor: cur,
                                start_win: POINT {
                                    x: rect.left,
                                    y: rect.top,
                                },
                                win_w: rect.right - rect.left,
                                win_h: rect.bottom - rect.top,
                            });
                            let _ = SetCapture(hwnd);
                        }
                    });
                }
                LRESULT(0)
            }
            WM_MOUSEMOVE => {
                RUNTIME.with(|cell| {
                    let b = cell.borrow();
                    let Some(rt) = b.as_ref() else { return };
                    let Some(drag) = &rt.dragging else { return };
                    let mut cur = POINT::default();
                    if GetCursorPos(&mut cur).is_ok() {
                        let raw_x = drag.start_win.x + (cur.x - drag.start_cursor.x);
                        let raw_y = drag.start_win.y + (cur.y - drag.start_cursor.y);
                        let max_x = rt.anchor.x + (rt.anchor.width - drag.win_w).max(0);
                        let max_y = rt.anchor.y + (rt.anchor.height - drag.win_h).max(0);
                        let nx = raw_x.clamp(rt.anchor.x, max_x);
                        let ny = raw_y.clamp(rt.anchor.y, max_y);
                        let _ = SetWindowPos(
                            hwnd,
                            HWND_TOPMOST,
                            nx,
                            ny,
                            0,
                            0,
                            SWP_NOSIZE | SWP_NOACTIVATE,
                        );
                    }
                });
                LRESULT(0)
            }
            WM_LBUTTONUP => {
                RUNTIME.with(|cell| {
                    let mut b = cell.borrow_mut();
                    let Some(rt) = b.as_mut() else { return };
                    let Some(drag) = rt.dragging.take() else { return };
                    let _ = ReleaseCapture();
                    let mut rect = RECT::default();
                    if GetWindowRect(hwnd, &mut rect).is_ok() {
                        finish_drag(rt, drag.slot, rect.left, rect.top);
                    }
                });
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    pub fn overlay_thread_main() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let tid = GetCurrentThreadId();
            if let Some(m) = OVERLAY.get() {
                if let Ok(mut g) = m.lock() {
                    g.thread_id = tid;
                }
            }

            let Ok(hinst) = GetModuleHandleW(None) else {
                CoUninitialize();
                return;
            };
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: w!("UrbanNativeOverlayClass"),
                ..Default::default()
            };
            let _ = RegisterClassW(&wc);

            let d2d: ID2D1Factory =
                match D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None) {
                    Ok(f) => f,
                    Err(_) => {
                        CoUninitialize();
                        return;
                    }
                };
            let dwrite: IDWriteFactory = match DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED) {
                Ok(f) => f,
                Err(_) => {
                    CoUninitialize();
                    return;
                }
            };
            let wic: IWICImagingFactory = match CoCreateInstance(
                &CLSID_WICImagingFactory,
                None,
                CLSCTX_INPROC_SERVER,
            ) {
                Ok(f) => f,
                Err(_) => {
                    CoUninitialize();
                    return;
                }
            };

            let props = D2D1_RENDER_TARGET_PROPERTIES {
                r#type: D2D1_RENDER_TARGET_TYPE_SOFTWARE,
                pixelFormat: D2D1_PIXEL_FORMAT {
                    format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                },
                dpiX: 96.0,
                dpiY: 96.0,
                usage: D2D1_RENDER_TARGET_USAGE_NONE,
                minLevel: D2D1_FEATURE_LEVEL_DEFAULT,
            };
            let dc_rt = match d2d.CreateDCRenderTarget(&props) {
                Ok(rt) => rt,
                Err(_) => {
                    CoUninitialize();
                    return;
                }
            };
            // Grayscale text antialiasing avoids ClearType RGB fringes on transparent layered windows.
            dc_rt.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);

            let gold_geom = build_gold_geometry(&d2d);
            let rt = OverlayRuntime {
                _d2d: d2d,
                dwrite,
                wic,
                dc_rt,
                gold_geom,
                windows: HashMap::new(),
                sizes: HashMap::new(),
                icon_bitmaps: HashMap::new(),
                last_hashes: HashMap::new(),
                interactive: false,
                anchor: primary_monitor_rect(),
                dragging: None,
            };
            RUNTIME.with(|cell| {
                *cell.borrow_mut() = Some(rt);
            });

            // Sync once in case show() was called before thread finished booting
            RUNTIME.with(|cell| {
                if let Some(rt) = cell.borrow_mut().as_mut() {
                    sync_all(rt);
                }
            });

            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                if msg.message == WM_OVERLAY_SHUTDOWN {
                    RUNTIME.with(|cell| {
                        if let Some(rt) = cell.borrow_mut().as_mut() {
                            destroy_all_windows(rt);
                            rt.icon_bitmaps.clear();
                        }
                    });
                    break;
                }
                if msg.message == WM_OVERLAY_SYNC {
                    RUNTIME.with(|cell| {
                        if let Some(rt) = cell.borrow_mut().as_mut() {
                            sync_all(rt);
                        }
                    });
                    continue;
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            RUNTIME.with(|cell| {
                *cell.borrow_mut() = None;
            });
            CoUninitialize();
        }
    }
}
