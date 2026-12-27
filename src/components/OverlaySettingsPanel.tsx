import { Eye, EyeOff, Move, RotateCcw } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { widgetPanelBackground } from "../lib/overlayHud";
import {
  pushOverlaySettings,
  setOverlayPreview,
} from "../lib/useOverlayHudBridge";
import { api } from "../lib/tauri";
import {
  LIVE_HUD_OVERLAY_ID,
  defaultOverlayWidget,
  normalizeLiveHudOverlay,
  resetOverlayPositions,
  type AppSettings,
  type InteractionMode,
  type LiveHudOverlaySettings,
  type OverlayBuildLayout,
  type OverlayWidgetId,
  type OverlayWidgetSettings,
} from "../lib/types";
import { Toggle } from "./Toggle";

type OverlayCompat = {
  windowMode: "fullscreen" | "borderless" | "windowed" | "unknown";
  compatible: boolean;
  gameWindowFound: boolean;
  message: string | null;
  screenWidth?: number;
  screenHeight?: number;
  resolutionSource?: "game" | "monitor";
};

type Props = {
  settings: AppSettings;
  onSettingsChange: (next: AppSettings) => void;
};

const WIDGET_ORDER: OverlayWidgetId[] = ["skill", "build", "gold", "stacks"];

const WIDGET_META: Record<
  OverlayWidgetId,
  { label: string; desc: string }
> = {
  skill: {
    label: "Ability Order",
    desc: "Shows your current and next level-up skill right above your HUD.",
  },
  build: {
    label: "Item Build",
    desc: "Tracks your recommended buy path and highlights your next item.",
  },
  gold: {
    label: "Gold Leads",
    desc: "Live lane-by-lane and team economy gold lead tracker.",
  },
  stacks: {
    label: "Stack Pace",
    desc: "Target stack pace on infinite-stacking champions (Veigar, Senna, Nasus, Smolder, etc.).",
  },
};

const COLOR_PRESETS = ["#0e1116", "#161b22", "#101824", "#18141e", "#000000"];

const HEX6 = /^#[0-9a-fA-F]{6}$/;

function normalizeHex(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!s.startsWith("#")) s = `#${s}`;
  if (HEX6.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    const r = s[1];
    const g = s[2];
    const b = s[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

function hudOf(settings: AppSettings): LiveHudOverlaySettings {
  return normalizeLiveHudOverlay(settings.overlays?.liveHudOverlay);
}

function fallbackScreenSize(): { w: number; h: number } {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = Math.max(800, Math.round((window.screen?.width || 1920) * dpr));
  const h = Math.max(600, Math.round((window.screen?.height || 1080) * dpr));
  return { w, h };
}

/**
 * Exact native pixel dimensions matching `src-tauri/src/services/native_overlay.rs`.
 * Keeps the Studio preview 1:1 proportional to the real Win32 overlay on any monitor.
 */
function nativeWidgetPixels(
  id: OverlayWidgetId,
  cfg: OverlayWidgetSettings,
  showTitles: boolean,
): { w: number; h: number } {
  const padX = 12;
  const padY = 9;
  const titleH = showTitles ? 16 : 0;

  if (id === "skill") {
    const side = 36;
    const main = 52;
    const gap = 9;
    return {
      w: Math.ceil(padX * 2 + side + gap + main + gap + side),
      h: Math.ceil(padY * 2 + titleH + main),
    };
  }

  if (id === "build") {
    const vertical = cfg.layout === "vertical";
    const showAlts = cfg.showAlternatives !== false;
    const side = 36;
    const main = 52;
    const altSz = 22;
    const altGap = 4;
    const gap = 9;
    const altPairW = altSz * 2 + altGap;
    const slotW = (sz: number) =>
      !vertical && showAlts
        ? Math.max(sz, altPairW)
        : vertical && showAlts
          ? sz + 6 + altPairW
          : sz;
    const sizes = [side, main, side, side];
    if (!vertical) {
      const totalW =
        sizes.reduce((sum, sz) => sum + slotW(sz), 0) + gap * 3;
      const altsH = showAlts ? altSz + 5 : 0;
      return {
        w: Math.ceil(padX * 2 + totalW),
        h: Math.ceil(padY * 2 + titleH + altsH + main),
      };
    }
    const maxW = Math.max(...sizes.map(slotW));
    const totalH = sizes.reduce((sum, sz) => sum + sz, 0) + gap * 3;
    return {
      w: Math.ceil(padX * 2 + maxW),
      h: Math.ceil(padY * 2 + titleH + totalH),
    };
  }

  if (id === "gold") {
    const fs = Math.max(11, Math.min(28, cfg.fontSize ?? 16));
    const teamH = Math.ceil(fs * 1.45);
    const rowH = Math.ceil(fs * 1.25);
    return {
      w: Math.ceil(padX * 2 + Math.max(fs * 8.6, 130)),
      h: Math.ceil(padY * 2 + titleH + teamH + 6 + 5 * rowH),
    };
  }

  // stacks
  const fs = Math.max(11, Math.min(28, cfg.fontSize ?? 16));
  const mainH = Math.ceil(fs * 1.4);
  const subH = Math.ceil(fs * 1.15);
  return {
    w: Math.ceil(padX * 2 + Math.max(fs * 8.8, 115) + 4),
    h: Math.ceil(padY * 2 + titleH + mainH + subH * 2 + 4),
  };
}

/** Exact same screen-clamping math as `compute_pos` in `native_overlay.rs`. */
function computeClampedPixelPos(
  pctX: number,
  pctY: number,
  widgetW: number,
  widgetH: number,
  screenW: number,
  screenH: number,
): { px: number; py: number; maxX: number; maxY: number } {
  const rawX = Math.round((pctX / 100) * screenW);
  const rawY = Math.round((pctY / 100) * screenH);
  const maxX = Math.max(0, screenW - widgetW);
  const maxY = Math.max(0, screenH - widgetH);
  return {
    px: Math.max(0, Math.min(maxX, rawX)),
    py: Math.max(0, Math.min(maxY, rawY)),
    maxX,
    maxY,
  };
}

export function OverlaySettingsPanel({ settings, onSettingsChange }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [compat, setCompat] = useState<OverlayCompat | null>(null);
  const [selectedId, setSelectedId] = useState<OverlayWidgetId>("build");
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [hostWidth, setHostWidth] = useState<number>(800);
  const [dragState, setDragState] = useState<{
    id: OverlayWidgetId;
    startClientX: number;
    startClientY: number;
    origPx: number;
    origPy: number;
    curPx: number;
    curPy: number;
    widgetW: number;
    widgetH: number;
  } | null>(null);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const hud = hudOf(settings);
  const selectedWidget = hud.widgets[selectedId];
  const showTitles = hud.showTitles !== false;

  const fallback = useMemo(() => fallbackScreenSize(), []);
  const screenW =
    compat?.screenWidth && compat.screenWidth >= 640
      ? compat.screenWidth
      : fallback.w;
  const screenH =
    compat?.screenHeight && compat.screenHeight >= 480
      ? compat.screenHeight
      : fallback.h;

  // Keep preview stage width synced with container resizes / sidebar toggle
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setHostWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute exact aspect-preserved stage dimensions & uniform scale factor
  const aspect = screenW / screenH;
  const maxStageHeight = 420;
  const stageW = Math.max(
    280,
    Math.min(hostWidth, Math.floor(maxStageHeight * aspect)),
  );
  const stageH = Math.max(150, Math.round(stageW / aspect));
  const scale = stageW / screenW;

  useEffect(() => {
    setHexDraft(null);
  }, [selectedId]);

  useEffect(() => {
    let cancelled = false;
    const refreshCompat = () => {
      void api
        .overlayCompat()
        .then((next) => {
          if (!cancelled) setCompat(next);
        })
        .catch(() => {
          if (!cancelled) setCompat(null);
        });
    };
    refreshCompat();
    window.addEventListener("resize", refreshCompat);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", refreshCompat);
    };
  }, [settings.leagueInstallPath]);

  async function persist(nextHud: LiveHudOverlaySettings) {
    setError(null);
    const next: AppSettings = {
      ...settings,
      overlays: { liveHudOverlay: nextHud },
    };
    onSettingsChange(next);
    try {
      await api.saveSettings(next);
      await pushOverlaySettings(nextHud);
    } catch (e) {
      setError(String(e));
    }
  }

  async function updateMode(mode: InteractionMode) {
    const nextHud = { ...hud, interactionMode: mode };
    await persist(nextHud);
    try {
      await api.setOverlayInteraction(LIVE_HUD_OVERLAY_ID, mode);
    } catch (e) {
      setError(String(e));
    }
  }

  async function enterInteractive() {
    setError(null);
    const nextHud: LiveHudOverlaySettings = {
      ...hud,
      interactionMode: "interactive",
    };
    onSettingsChange({
      ...settings,
      overlays: { liveHudOverlay: nextHud },
    });
    try {
      await api.saveSettings({
        ...settings,
        overlays: { liveHudOverlay: nextHud },
      });
      await pushOverlaySettings(nextHud);
      await api.showOverlay(LIVE_HUD_OVERLAY_ID, { pin: true });
      await setOverlayPreview(true);
      await api.setOverlayInteraction(LIVE_HUD_OVERLAY_ID, "interactive");
    } catch (e) {
      setError(String(e));
    }
  }

  async function toggleMaster(enabled: boolean) {
    const nextHud = { ...hud, enabled };
    await persist(nextHud);
    if (!enabled) {
      try {
        await setOverlayPreview(false);
        await api.hideOverlay(LIVE_HUD_OVERLAY_ID);
      } catch (e) {
        setError(String(e));
      }
    }
  }

  async function patchWidget(
    id: OverlayWidgetId,
    patch: Partial<OverlayWidgetSettings>,
  ) {
    const nextHud: LiveHudOverlaySettings = {
      ...hud,
      widgets: {
        ...hud.widgets,
        [id]: { ...hud.widgets[id], ...patch },
      },
    };
    await persist(nextHud);
  }

  async function showPreview() {
    setError(null);
    try {
      await api.showOverlay(LIVE_HUD_OVERLAY_ID, { pin: true });
      await pushOverlaySettings(hud);
      await setOverlayPreview(true);
      try {
        setCompat(await api.overlayCompat());
      } catch {
        /* ignore */
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function hideOverlay() {
    setError(null);
    try {
      await setOverlayPreview(false);
      await api.hideOverlay(LIVE_HUD_OVERLAY_ID);
    } catch (e) {
      setError(String(e));
    }
  }

  async function resetPositions() {
    const nextHud = resetOverlayPositions(hud);
    await persist(nextHud);
  }

  async function resetWidgetStyle(id: OverlayWidgetId) {
    const defaults = defaultOverlayWidget(id);
    setHexDraft(null);
    await patchWidget(id, {
      background: defaults.background,
      opacity: defaults.opacity,
    });
  }

  function onWidgetPointerDown(
    id: OverlayWidgetId,
    e: ReactPointerEvent<HTMLDivElement>,
  ) {
    if (e.button !== 0) return;
    e.preventDefault();
    setSelectedId(id);
    const w = hud.widgets[id];
    const size = nativeWidgetPixels(id, w, showTitles);
    const { px, py } = computeClampedPixelPos(
      w.x,
      w.y,
      size.w,
      size.h,
      screenW,
      screenH,
    );
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    setDragState({
      id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPx: px,
      origPy: py,
      curPx: px,
      curPy: py,
      widgetW: size.w,
      widgetH: size.h,
    });
  }

  function onWidgetPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragState || scale <= 0) return;
    const dxScreen = (e.clientX - dragState.startClientX) / scale;
    const dyScreen = (e.clientY - dragState.startClientY) / scale;
    const maxX = Math.max(0, screenW - dragState.widgetW);
    const maxY = Math.max(0, screenH - dragState.widgetH);
    const curPx = Math.max(0, Math.min(maxX, Math.round(dragState.origPx + dxScreen)));
    const curPy = Math.max(0, Math.min(maxY, Math.round(dragState.origPy + dyScreen)));
    setDragState((prev) => (prev ? { ...prev, curPx, curPy } : null));
  }

  function onWidgetPointerUp() {
    if (!dragState) return;
    const { id, curPx, curPy, origPx, origPy } = dragState;
    setDragState(null);
    if (curPx !== origPx || curPy !== origPy) {
      const nextX = Math.round((curPx / screenW) * 1000) / 10;
      const nextY = Math.round((curPy / screenH) * 1000) / 10;
      void patchWidget(id, { x: nextX, y: nextY });
    }
  }

  const radius = Math.max(0, Math.min(24, hud.borderRadius ?? 10));
  const resLabel = `${screenW} × ${screenH}${compat?.resolutionSource === "game" ? " | Game window" : " | Primary display"}`;

  // League HUD scales proportionally with vertical height (stays true on ultrawide too)
  const hudCenterW = Math.round(screenH * 0.54);
  const hudCenterH = Math.round(screenH * 0.115);
  const hudMinimapSz = Math.round(screenH * 0.215);
  const hudInset = Math.round(screenH * 0.014);

  return (
    <div className="ov-studio">
      {error ? <p className="error">{error}</p> : null}
      {compat && !compat.compatible && compat.message ? (
        <p className="muted settings-hint">{compat.message}</p>
      ) : null}

      {/* TOP BAR: MASTER SWITCH + SCREEN PREVIEW ACTIONS */}
      <div className="champ-page-card ov-studio-topbar">
        <div className="ov-studio-master">
          <Toggle
            checked={hud.enabled}
            onChange={(v) => void toggleMaster(v)}
            aria-label="Enable Live HUD"
          />
          <div>
            <strong>Live In-Game HUD</strong>
            <div className="muted">
              {hud.enabled
                ? "Active in Borderless / Windowed games"
                : "Disabled"}
            </div>
          </div>
        </div>

        <div className="ov-studio-actions">
          <button
            type="button"
            className="urban-ghost-btn"
            onClick={() => void showPreview()}
          >
            <Eye size={14} aria-hidden />
            <span>Test on screen</span>
          </button>
          <button
            type="button"
            className="urban-ghost-btn"
            onClick={() => void enterInteractive()}
          >
            <Move size={14} aria-hidden />
            <span>Move on screen</span>
          </button>
          <button
            type="button"
            className="urban-ghost-btn"
            onClick={() => void hideOverlay()}
          >
            <EyeOff size={14} aria-hidden />
            <span>Hide</span>
          </button>
          <button
            type="button"
            className="urban-ghost-btn"
            onClick={() => void resetPositions()}
          >
            <RotateCcw size={14} aria-hidden />
            <span>Reset layout</span>
          </button>
        </div>
      </div>

      {/* RESOLUTION-AWARE 1:1 SCALED VIRTUAL MONITOR STAGE */}
      <div className="champ-page-card ov-stage-card">
        <div className="champ-page-card-head">
          <span className="champ-page-section-title">
            Live Layout Preview
          </span>
          <span className="muted">
            {resLabel} | Click to edit | Drag to move
          </span>
        </div>

        <div className="ov-stage-host" ref={hostRef}>
          <div
            className="ov-stage"
            style={{ width: `${stageW}px`, height: `${stageH}px` }}
          >
            <div
              className="ov-stage-canvas"
              style={{
                width: `${screenW}px`,
                height: `${screenH}px`,
                transform: `scale(${scale})`,
              }}
            >
              {/* Proportioned League HUD reference silhouette */}
              <div className="ov-stage-mock-hud" aria-hidden>
                <div
                  className="ov-stage-mock-center"
                  style={{
                    width: `${hudCenterW}px`,
                    height: `${hudCenterH}px`,
                    bottom: `${hudInset}px`,
                  }}
                />
                <div
                  className="ov-stage-mock-minimap"
                  style={{
                    width: `${hudMinimapSz}px`,
                    height: `${hudMinimapSz}px`,
                    right: `${hudInset}px`,
                    bottom: `${hudInset}px`,
                  }}
                />
              </div>

              {WIDGET_ORDER.map((id) => {
                const w = hud.widgets[id];
                const size = nativeWidgetPixels(id, w, showTitles);
                const isDragging = dragState?.id === id;
                const clamped = computeClampedPixelPos(
                  w.x,
                  w.y,
                  size.w,
                  size.h,
                  screenW,
                  screenH,
                );
                const leftPx = isDragging ? dragState.curPx : clamped.px;
                const topPx = isDragging ? dragState.curPy : clamped.py;
                const isSelected = selectedId === id;
                const bg = widgetPanelBackground(w.background, w.opacity);
                const a = Math.max(0, Math.min(100, w.opacity)) / 100;
                const fs = Math.max(11, Math.min(28, w.fontSize ?? 16));
                const buildVertical = w.layout === "vertical";
                const buildAlts = w.showAlternatives !== false;

                return (
                  <div
                    key={id}
                    role="button"
                    tabIndex={0}
                    className={`ov-stage-widget is-${id}${isSelected ? " is-selected" : ""}${!w.enabled ? " is-disabled" : ""}`}
                    style={{
                      left: `${leftPx}px`,
                      top: `${topPx}px`,
                      width: `${size.w}px`,
                      height: `${size.h}px`,
                      background: bg,
                      borderRadius: `${radius}px`,
                      boxShadow: isSelected
                        ? "inset 0 0 0 2px var(--accent), 0 0 0 5px color-mix(in srgb, var(--accent) 40%, transparent)"
                        : a <= 0
                          ? "none"
                          : `inset 0 0 0 2px rgba(255, 255, 255, ${0.14 * a})`,
                    }}
                    onPointerDown={(e) => onWidgetPointerDown(id, e)}
                    onPointerMove={onWidgetPointerMove}
                    onPointerUp={onWidgetPointerUp}
                    onPointerCancel={onWidgetPointerUp}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") setSelectedId(id);
                    }}
                  >
                    {showTitles ? (
                      <div className="ov-mock-title">
                        {WIDGET_META[id].label}
                      </div>
                    ) : null}

                    {id === "skill" ? (
                      <div className="ov-mock-skill">
                        <span className="ov-mock-key is-side muted">Q</span>
                        <span className="ov-mock-key is-main is-now">E</span>
                        <span className="ov-mock-key is-side">W</span>
                      </div>
                    ) : null}

                    {id === "build" ? (
                      <div
                        className={`ov-mock-build${buildVertical ? " is-vert" : ""}`}
                      >
                        {(["done", "next", "up", "up"] as const).map(
                          (kind, idx) => (
                            <div
                              key={idx}
                              className={`ov-mock-build-slot${buildVertical ? " is-vert" : ""}`}
                            >
                              {buildAlts && !buildVertical ? (
                                <div className="ov-mock-alts">
                                  <span className="ov-mock-alt" />
                                  <span className="ov-mock-alt" />
                                </div>
                              ) : null}
                              <span
                                className={`ov-mock-item is-${kind}${idx === 1 ? " is-main" : " is-side"}`}
                              />
                              {buildAlts && buildVertical ? (
                                <div className="ov-mock-alts">
                                  <span className="ov-mock-alt" />
                                  <span className="ov-mock-alt" />
                                </div>
                              ) : null}
                            </div>
                          ),
                        )}
                      </div>
                    ) : null}

                    {id === "gold" ? (
                      <div
                        className="ov-mock-gold"
                        style={{ fontSize: `${fs}px` }}
                      >
                        <div className="ov-mock-gold-team is-pos">+1420</div>
                        <div className="ov-mock-gold-row">
                          <span className="muted">TOP</span>
                          <span className="is-pos">+620</span>
                        </div>
                        <div className="ov-mock-gold-row">
                          <span className="muted">JUN</span>
                          <span className="is-pos">+340</span>
                        </div>
                        <div className="ov-mock-gold-row">
                          <span className="muted">MID</span>
                          <span className="is-neg">-240</span>
                        </div>
                        <div className="ov-mock-gold-row">
                          <span className="muted">ADC</span>
                          <span className="is-pos">+480</span>
                        </div>
                        <div className="ov-mock-gold-row">
                          <span className="muted">SUP</span>
                          <span className="is-pos">+220</span>
                        </div>
                      </div>
                    ) : null}

                    {id === "stacks" ? (
                      <div
                        className="ov-mock-stacks"
                        style={{ fontSize: `${fs}px` }}
                      >
                        <div className="ov-mock-stacks-main">184 / 225</div>
                        <div className="ov-mock-stacks-sub is-pos">
                          +18 | 9.2/m | ETA 22m
                        </div>
                        <div className="ov-mock-stacks-curve muted">
                          curve 166
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM 2-COLUMN INSPECTOR */}
      <div className="champ-two-col">
        {/* LEFT: SELECTED WIDGET INSPECTOR */}
        <div className="champ-page-card">
          <div className="champ-page-card-head">
            <span className="champ-page-section-title">Widget Settings</span>
            <button
              type="button"
              className="champ-link-btn"
              onClick={() => void resetWidgetStyle(selectedId)}
            >
              Reset style
            </button>
          </div>

          <div className="champ-archetype-pills" role="tablist">
            {WIDGET_ORDER.map((id) => {
              const on = hud.widgets[id].enabled;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={selectedId === id}
                  className={`champ-archetype-pill${selectedId === id ? " is-active" : ""}`}
                  onClick={() => setSelectedId(id)}
                >
                  <span
                    className={`ov-pill-dot${on ? " is-on" : ""}`}
                    aria-hidden
                  />
                  <span>{WIDGET_META[id].label}</span>
                </button>
              );
            })}
          </div>

          <p className="muted ov-widget-desc">{WIDGET_META[selectedId].desc}</p>

          <div className="ov-controls-list">
            <div className="ov-control-row">
              <span>Show {WIDGET_META[selectedId].label}</span>
              <Toggle
                checked={selectedWidget.enabled}
                onChange={(v) => void patchWidget(selectedId, { enabled: v })}
                aria-label={`Show ${WIDGET_META[selectedId].label}`}
              />
            </div>

            <div className="ov-control-row">
              <span>Opacity</span>
              <div className="ov-slider-wrap">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={selectedWidget.opacity}
                  onChange={(e) =>
                    void patchWidget(selectedId, {
                      opacity: Number(e.target.value),
                    })
                  }
                />
                <span className="muted ov-slider-val">
                  {selectedWidget.opacity}%
                </span>
              </div>
            </div>

            <div className="ov-control-row">
              <span>Background</span>
              <div className="ov-color-wrap">
                {COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`ov-swatch${selectedWidget.background.toLowerCase() === c ? " is-active" : ""}`}
                    style={{ background: c }}
                    title={c}
                    onClick={() => {
                      setHexDraft(null);
                      void patchWidget(selectedId, { background: c });
                    }}
                  />
                ))}
                <input
                  className="overlay-hex-input"
                  type="text"
                  spellCheck={false}
                  maxLength={7}
                  value={hexDraft ?? selectedWidget.background}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setHexDraft(raw);
                    const norm = normalizeHex(raw);
                    if (norm) void patchWidget(selectedId, { background: norm });
                  }}
                  onBlur={() => setHexDraft(null)}
                />
              </div>
            </div>

            {selectedId === "build" ? (
              <>
                <div className="ov-control-row">
                  <span>Layout</span>
                  <div className="champ-archetype-pills">
                    {(["horizontal", "vertical"] as OverlayBuildLayout[]).map(
                      (dir) => (
                        <button
                          key={dir}
                          type="button"
                          className={`champ-archetype-pill${(selectedWidget.layout ?? "horizontal") === dir ? " is-active" : ""}`}
                          onClick={() =>
                            void patchWidget("build", { layout: dir })
                          }
                        >
                          {dir === "horizontal" ? "Horizontal" : "Vertical"}
                        </button>
                      ),
                    )}
                  </div>
                </div>
                <div className="ov-control-row">
                  <span>Show item alternatives</span>
                  <Toggle
                    checked={selectedWidget.showAlternatives !== false}
                    onChange={(v) =>
                      void patchWidget("build", { showAlternatives: v })
                    }
                    aria-label="Show alternatives"
                  />
                </div>
              </>
            ) : null}

            {selectedId === "gold" || selectedId === "stacks" ? (
              <div className="ov-control-row">
                <span>Font size</span>
                <div className="ov-slider-wrap">
                  <input
                    type="range"
                    min={11}
                    max={28}
                    value={selectedWidget.fontSize ?? 16}
                    onChange={(e) =>
                      void patchWidget(selectedId, {
                        fontSize: Number(e.target.value),
                      })
                    }
                  />
                  <span className="muted ov-slider-val">
                    {selectedWidget.fontSize ?? 16}px
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* RIGHT: GLOBAL HUD BEHAVIOR */}
        <div className="champ-page-card">
          <div className="champ-page-card-head">
            <span className="champ-page-section-title">Global HUD Style</span>
          </div>

          <div className="ov-controls-list">
            <div className="ov-control-row">
              <div>
                <div>Click-through mode</div>
                <div className="muted ov-row-hint">
                  Keep enabled in games so clicks pass through to League
                </div>
              </div>
              <Toggle
                checked={hud.interactionMode === "clickThrough"}
                onChange={(v) =>
                  void updateMode(v ? "clickThrough" : "interactive")
                }
                aria-label="Click-through"
              />
            </div>

            <div className="ov-control-row">
              <div>
                <div>Widget headers</div>
                <div className="muted ov-row-hint">
                  Show compact titles inside each HUD panel
                </div>
              </div>
              <Toggle
                checked={showTitles}
                onChange={(v) => void persist({ ...hud, showTitles: v })}
                aria-label="Widget titles"
              />
            </div>

            <div className="ov-control-row">
              <span>Corner radius</span>
              <div className="ov-slider-wrap">
                <input
                  type="range"
                  min={0}
                  max={24}
                  value={radius}
                  onChange={(e) =>
                    void persist({
                      ...hud,
                      borderRadius: Number(e.target.value),
                    })
                  }
                />
                <span className="muted ov-slider-val">{radius}px</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
