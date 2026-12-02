import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  abilityIconUrl,
  itemIconUrl,
  loadChampionAbilities,
  loadDdragonGameData,
  setChampionIdMap,
  setDdragonVersion,
} from "../lib/ddragon";
import {
  emptyPayload,
  sampleOverlayHudPayload,
  widgetPanelBackground,
  type OverlayHudPayload,
} from "../lib/overlayHud";
import {
  OVERLAY_HUD_EVENT,
  OVERLAY_LAYOUT_EVENT,
  OVERLAY_PREVIEW_EVENT,
  OVERLAY_SETTINGS_EVENT,
  OVERLAY_TRACKING_EVENT,
  setOverlayPreview,
} from "../lib/useOverlayHudBridge";
import { api } from "../lib/tauri";
import {
  defaultLiveHudOverlay,
  defaultOverlayWidget,
  LIVE_HUD_OVERLAY_ID,
  normalizeLiveHudOverlay,
  type LiveHudOverlaySettings,
  type OverlayWidgetId,
  type OverlayWidgetSettings,
} from "../lib/types";

type DragState = {
  id: OverlayWidgetId;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  dx: number;
  dy: number;
  /** Widget size at drag start - used to keep the panel fully on-screen. */
  elW: number;
  elH: number;
};

/** Clamp % position / pixel drag so the widget stays fully inside the viewport. */
function clampWidgetPlacement(
  originX: number,
  originY: number,
  dx: number,
  dy: number,
  elW: number,
  elH: number,
): { x: number; y: number; dx: number; dy: number } {
  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  const maxX = Math.max(0, ((vw - Math.max(1, elW)) / vw) * 100);
  const maxY = Math.max(0, ((vh - Math.max(1, elH)) / vh) * 100);
  const x = Math.max(0, Math.min(maxX, originX + (dx / vw) * 100));
  const y = Math.max(0, Math.min(maxY, originY + (dy / vh) * 100));
  return {
    x,
    y,
    dx: ((x - originX) / 100) * vw,
    dy: ((y - originY) / 100) * vh,
  };
}

function panelStyle(
  cfg: OverlayWidgetSettings,
  borderRadius: number,
  dragOffset: { dx: number; dy: number } | null,
): CSSProperties {
  const a = Math.max(0, Math.min(100, cfg.opacity)) / 100;
  const radius = Math.max(0, Math.min(24, borderRadius ?? 10));
  return {
    left: `${cfg.x}%`,
    top: `${cfg.y}%`,
    background: widgetPanelBackground(cfg.background, cfg.opacity),
    borderColor: a <= 0 ? "transparent" : `rgba(255, 255, 255, ${0.08 * a})`,
    borderRadius: `${radius}px`,
    boxShadow: "none",
    ...(dragOffset
      ? { transform: `translate(${dragOffset.dx}px, ${dragOffset.dy}px)` }
      : undefined),
  };
}

const WIDGET_IDS: OverlayWidgetId[] = ["skill", "build", "gold", "stacks"];

/** Pull widgets back on-screen when titles/layout change their height. */
function clampAllWidgetPositions(
  hud: LiveHudOverlaySettings,
): LiveHudOverlaySettings {
  let changed = false;
  const widgets = { ...hud.widgets };
  for (const id of WIDGET_IDS) {
    const w = widgets[id];
    if (!w.enabled) continue;
    const el = document.querySelector(
      `[data-ov-widget="${id}"]`,
    ) as HTMLElement | null;
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    const { x, y } = clampWidgetPlacement(
      w.x,
      w.y,
      0,
      0,
      rect.width,
      rect.height,
    );
    if (x !== w.x || y !== w.y) {
      widgets[id] = { ...w, x, y };
      changed = true;
    }
  }
  if (!changed) return hud;
  return normalizeLiveHudOverlay({ ...hud, widgets });
}

/** Ability icon filenames come from a per-champion DDragon fetch — re-render when ready. */
function useAbilityReady(
  championId: number,
  slot: string,
  /** Overlay boot finished (CDN version + champion id map). */
  cdnReady: boolean,
) {
  const [ready, setReady] = useState(() =>
    Boolean(abilityIconUrl(championId, slot)),
  );

  useEffect(() => {
    let cancelled = false;
    if (!cdnReady || !championId || !slot) {
      setReady(false);
      return;
    }
    if (abilityIconUrl(championId, slot)) {
      setReady(true);
      return;
    }
    setReady(false);
    void loadChampionAbilities(championId).then(() => {
      if (!cancelled) setReady(Boolean(abilityIconUrl(championId, slot)));
    });
    return () => {
      cancelled = true;
    };
  }, [championId, slot, cdnReady]);

  return ready;
}

function SkillIcon({
  championId,
  letter,
  size,
  dim,
  cdnReady,
}: {
  championId: number;
  letter: string | null;
  size: number;
  dim?: boolean;
  cdnReady: boolean;
}) {
  const ready = useAbilityReady(championId, letter ?? "", cdnReady);
  if (!letter) {
    return (
      <span
        className="live-ov-skill-empty"
        style={{ width: size, height: size }}
      />
    );
  }
  const src = ready ? abilityIconUrl(championId, letter) : "";
  return (
    <span
      className={`live-ov-skill-slot${dim ? " is-dim" : ""}`}
      style={{ width: size, height: size }}
    >
      {src ? (
        <img
          src={src}
          alt={letter}
          width={size}
          height={size}
          decoding="async"
          draggable={false}
        />
      ) : (
        <span className="live-ov-skill-letter">{letter}</span>
      )}
      <span className="live-ov-skill-key">{letter}</span>
    </span>
  );
}

function OverlayWidgetTitle({
  show,
  children,
  suffix,
}: {
  show: boolean;
  children: string;
  suffix?: string | null;
}) {
  if (!show) return null;
  return (
    <div className="live-ov-widget-title">
      {children}
      {suffix ? (
        <span className="live-ov-widget-title-suffix">{suffix}</span>
      ) : null}
    </div>
  );
}

const SKILL_SIDE_SIZE = 36;
const SKILL_CURRENT_SIZE = 52;
const ALT_SIZE = 22;

function AbilityWidget({
  cfg,
  payload,
  showTitle,
  borderRadius,
  interactive,
  dragging,
  dragOffset,
  onDragStart,
  cdnReady,
}: {
  cfg: OverlayWidgetSettings;
  payload: OverlayHudPayload;
  showTitle: boolean;
  borderRadius: number;
  interactive: boolean;
  dragging: boolean;
  dragOffset: { dx: number; dy: number } | null;
  onDragStart: (id: OverlayWidgetId, e: ReactPointerEvent) => void;
  cdnReady: boolean;
}) {
  if (!cfg.enabled) return null;
  return (
    <div
      className={`live-ov-widget live-ov-skill${showTitle ? " has-title" : ""}${interactive ? " is-interactive" : ""}${dragging ? " is-dragging" : ""}`}
      data-ov-widget="skill"
      style={panelStyle(cfg, borderRadius, dragOffset)}
      onPointerDown={(e) => onDragStart("skill", e)}
      onDragStart={(e) => e.preventDefault()}
    >
      <OverlayWidgetTitle show={showTitle}>Ability order</OverlayWidgetTitle>
      <div className="live-ov-widget-body">
        <SkillIcon
          championId={payload.championId}
          letter={payload.skill.last}
          size={SKILL_SIDE_SIZE}
          dim
          cdnReady={cdnReady}
        />
        <SkillIcon
          championId={payload.championId}
          letter={payload.skill.current}
          size={SKILL_CURRENT_SIZE}
          cdnReady={cdnReady}
        />
        <SkillIcon
          championId={payload.championId}
          letter={payload.skill.next}
          size={SKILL_SIDE_SIZE}
          dim
          cdnReady={cdnReady}
        />
      </div>
    </div>
  );
}

function ItemIconImg({
  itemId,
  size,
}: {
  itemId: number;
  size: number;
}) {
  const src = itemIconUrl(itemId);
  if (!src) {
    return (
      <span className="live-ov-item-fallback" style={{ width: size, height: size }}>
        {itemId}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      decoding="async"
      draggable={false}
    />
  );
}

type BuildTierKind = "last" | "current" | "next" | "next2";

const BUILD_ALT_SLOTS = 2;

function BuildTierSlot({
  step,
  kind,
  showAlts,
  vertical,
  owned,
}: {
  step: OverlayHudPayload["build"]["steps"][number] | null;
  kind: BuildTierKind;
  showAlts: boolean;
  vertical: boolean;
  owned: boolean;
}) {
  const isCurrent = kind === "current";
  const isUpcoming = kind === "next" || kind === "next2";
  const primarySize = isCurrent ? SKILL_CURRENT_SIZE : SKILL_SIDE_SIZE;
  // Starter may include potion stacks (same as in-app); keep first icon large.
  const primaryIds = (step?.primaryIds ?? []).filter((id) => id > 0);
  const potSize = Math.max(18, Math.round(primarySize * 0.55));
  const altIds = step?.altIds.slice(0, BUILD_ALT_SLOTS) ?? [];
  const alts = showAlts ? (
    <div className="live-ov-build-alts" aria-hidden={!step || altIds.length === 0}>
      {Array.from({ length: BUILD_ALT_SLOTS }, (_, i) => {
        const altId = altIds[i];
        if (altId && altId > 0) {
          return (
            <span className="live-ov-item is-alt" key={`alt-${altId}-${i}`}>
              <ItemIconImg itemId={altId} size={ALT_SIZE} />
            </span>
          );
        }
        return (
          <span
            className="live-ov-item is-alt is-placeholder"
            key={`alt-ph-${i}`}
            style={{ width: ALT_SIZE, height: ALT_SIZE }}
          />
        );
      })}
    </div>
  ) : null;

  return (
    <div
      className={`live-ov-build-step is-${kind}${vertical ? " is-vertical-slot" : ""}${primaryIds.length > 1 ? " has-pots" : ""}`}
    >
      {!vertical ? alts : null}
      <div className="live-ov-build-primary">
        {primaryIds.length > 0 ? (
          primaryIds.map((primaryId, pi) => (
            <span
              key={`p-${primaryId}-${pi}`}
              className={`live-ov-item${pi > 0 ? " is-pot" : ""}${owned ? " is-owned" : ""}${isCurrent && !owned ? " is-current" : ""}${isUpcoming ? " is-dim" : ""}`}
            >
              <ItemIconImg
                itemId={primaryId}
                size={pi === 0 ? primarySize : potSize}
              />
            </span>
          ))
        ) : (
          <span
            className="live-ov-item is-empty"
            style={{ width: primarySize, height: primarySize }}
          />
        )}
      </div>
      {vertical ? alts : null}
    </div>
  );
}

function BuildWidget({
  cfg,
  payload,
  showTitle,
  borderRadius,
  interactive,
  dragging,
  dragOffset,
  onDragStart,
}: {
  cfg: OverlayWidgetSettings;
  payload: OverlayHudPayload;
  showTitle: boolean;
  borderRadius: number;
  interactive: boolean;
  dragging: boolean;
  dragOffset: { dx: number; dy: number } | null;
  onDragStart: (id: OverlayWidgetId, e: ReactPointerEvent) => void;
}) {
  if (!cfg.enabled) return null;
  const vertical = cfg.layout === "vertical";
  const showAlts = cfg.showAlternatives !== false;
  const steps = payload.build.steps;
  const rawNext = Math.max(0, payload.build.nextIndex);
  const complete = steps.length > 0 && rawNext >= steps.length;
  // Focus the next purchase; if finished, stop on the final owned item.
  let focus = rawNext;
  if (complete) focus = steps.length - 1;
  const lastStep = focus > 0 ? (steps[focus - 1] ?? null) : null;
  const currentStep = steps[focus] ?? null;
  const nextStep =
    !complete && focus + 1 < steps.length ? (steps[focus + 1] ?? null) : null;
  const next2Step =
    !complete && focus + 2 < steps.length ? (steps[focus + 2] ?? null) : null;
  // Keep alt slot footprint for stable size, but clear alt icons when done
  // so it does not look like the next goal is a last-step alternative.
  const stripAlts = <T extends { altIds: number[] } | null>(s: T): T =>
    complete && s ? ({ ...s, altIds: [] } as T) : s;

  return (
    <div
      className={`live-ov-widget live-ov-build${showTitle ? " has-title" : ""}${vertical ? " is-vertical" : ""}${showAlts ? " has-alts" : ""}${interactive ? " is-interactive" : ""}${dragging ? " is-dragging" : ""}`}
      data-ov-widget="build"
      style={panelStyle(cfg, borderRadius, dragOffset)}
      onPointerDown={(e) => onDragStart("build", e)}
      onDragStart={(e) => e.preventDefault()}
    >
      <OverlayWidgetTitle
        show={showTitle}
        suffix={payload.build.offPath ? " - diff" : null}
      >
        Item build
      </OverlayWidgetTitle>
      <div
        className={`live-ov-widget-body${vertical ? " is-vertical" : ""}${showAlts ? " has-alts" : ""}`}
      >
        {steps.length === 0 ? (
          <span className="live-ov-muted">No build</span>
        ) : (
          <>
            <BuildTierSlot
              step={stripAlts(lastStep)}
              kind="last"
              showAlts={showAlts}
              vertical={vertical}
              owned
            />
            <BuildTierSlot
              step={stripAlts(currentStep)}
              kind="current"
              showAlts={showAlts}
              vertical={vertical}
              owned={complete}
            />
            <BuildTierSlot
              step={nextStep}
              kind="next"
              showAlts={showAlts}
              vertical={vertical}
              owned={false}
            />
            <BuildTierSlot
              step={next2Step}
              kind="next2"
              showAlts={showAlts}
              vertical={vertical}
              owned={false}
            />
          </>
        )}
      </div>
    </div>
  );
}

function GoldWidget({
  cfg,
  payload,
  showTitle,
  borderRadius,
  interactive,
  dragging,
  dragOffset,
  onDragStart,
}: {
  cfg: OverlayWidgetSettings;
  payload: OverlayHudPayload;
  showTitle: boolean;
  borderRadius: number;
  interactive: boolean;
  dragging: boolean;
  dragOffset: { dx: number; dy: number } | null;
  onDragStart: (id: OverlayWidgetId, e: ReactPointerEvent) => void;
}) {
  if (!cfg.enabled) return null;
  const team = payload.teamDiff;
  const teamLabel = team === 0 ? "0" : `${team > 0 ? "+" : ""}${team}`;
  const fontSize = cfg.fontSize ?? 16;
  const teamIcon =
    team < 0 ? "/gold_icon_enemy.svg" : "/gold_icon_ally.svg";
  return (
    <div
      className={`live-ov-widget live-ov-gold${showTitle ? " has-title" : ""}${interactive ? " is-interactive" : ""}${dragging ? " is-dragging" : ""}`}
      data-ov-widget="gold"
      style={{
        ...panelStyle(cfg, borderRadius, dragOffset),
        fontSize: `${fontSize}px`,
      }}
      onPointerDown={(e) => onDragStart("gold", e)}
      onDragStart={(e) => e.preventDefault()}
    >
      <OverlayWidgetTitle show={showTitle}>Gold leads</OverlayWidgetTitle>
      <div className="live-ov-widget-body is-column">
        <div
          className={`live-ov-gold-team${team > 0 ? " is-up" : team < 0 ? " is-down" : ""}`}
        >
          {teamLabel}
          <img
            className="gold-diff-icon"
            src={teamIcon}
            alt=""
            width={14}
            height={14}
            draggable={false}
          />
        </div>
        <div className="live-ov-gold-lanes">
          {payload.lanes.map((lane) => {
            const label =
              lane.diff === 0
                ? "0"
                : `${lane.diff > 0 ? "+" : ""}${lane.diff}`;
            const icon =
              lane.diff < 0 ? "/gold_icon_enemy.svg" : "/gold_icon_ally.svg";
            return (
              <div className="live-ov-gold-row" key={lane.role}>
                <span className="live-ov-gold-role">
                  {lane.role.slice(0, 3)}
                </span>
                <span
                  className={`live-ov-gold-diff${lane.diff > 0 ? " is-up" : lane.diff < 0 ? " is-down" : ""}`}
                >
                  {label}
                  <img
                    className="gold-diff-icon"
                    src={icon}
                    alt=""
                    width={11}
                    height={11}
                    draggable={false}
                  />
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StacksWidget({
  cfg,
  payload,
  showTitle,
  borderRadius,
  interactive,
  dragging,
  dragOffset,
  onDragStart,
}: {
  cfg: OverlayWidgetSettings;
  payload: OverlayHudPayload;
  showTitle: boolean;
  borderRadius: number;
  interactive: boolean;
  dragging: boolean;
  dragOffset: { dx: number; dy: number } | null;
  onDragStart: (id: OverlayWidgetId, e: ReactPointerEvent) => void;
}) {
  if (!cfg.enabled) return null;
  const s = payload.stacks;
  // Only mount for the 12 stacking champions.
  if (!s?.active || !s.key) return null;
  const fontSize = cfg.fontSize ?? 16;
  const delta = s.paceDelta;
  const deltaLabel =
    delta == null
      ? null
      : delta === 0
        ? "0"
        : `${delta > 0 ? "+" : ""}${delta}`;
  return (
    <div
      className={`live-ov-widget live-ov-stacks${showTitle ? " has-title" : ""}${interactive ? " is-interactive" : ""}${dragging ? " is-dragging" : ""}`}
      data-ov-widget="stacks"
      style={{
        ...panelStyle(cfg, borderRadius, dragOffset),
        fontSize: `${fontSize}px`,
      }}
      onPointerDown={(e) => onDragStart("stacks", e)}
      onDragStart={(e) => e.preventDefault()}
    >
      <OverlayWidgetTitle show={showTitle}>Stack pace</OverlayWidgetTitle>
      <div className="live-ov-widget-body is-column live-ov-stacks-body">
        {s.mode === "live" ? (
          <>
            <div className="live-ov-stacks-main">
              <span className="live-ov-stacks-current">
                {s.currentStacks ?? "—"}
                <span className="live-ov-stacks-unit">{s.unit}</span>
              </span>
              <span className="live-ov-stacks-sep">/</span>
              <span className="live-ov-stacks-target">{s.targetGoal}</span>
            </div>
            <div className="live-ov-stacks-meta">
              {deltaLabel != null ? (
                <span
                  className={`live-ov-stacks-delta${delta != null && delta > 0 ? " is-up" : delta != null && delta < 0 ? " is-down" : ""}`}
                >
                  {deltaLabel}
                </span>
              ) : null}
              {s.stacksPerMin != null ? (
                <span className="live-ov-stacks-rate">
                  {s.stacksPerMin}/min
                </span>
              ) : null}
              <span className="live-ov-stacks-eta">ETA {s.etaLabel}</span>
            </div>
            <div className="live-ov-stacks-curve">
              curve {s.goalNow}
            </div>
          </>
        ) : (
          <>
            <div className="live-ov-stacks-main">
              <span className="live-ov-stacks-current">
                {s.goalNow}
                <span className="live-ov-stacks-unit">{s.unit}</span>
              </span>
            </div>
            <div className="live-ov-stacks-meta">
              <span className="live-ov-stacks-goal-at">
                {s.goalAtLabel ?? `Goal @ ${s.etaLabel}`}
              </span>
            </div>
            <div className="live-ov-stacks-curve">
              next {s.targetGoal} · {s.etaLabel}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function LiveOverlay() {
  const [hud, setHud] = useState<OverlayHudPayload>(emptyPayload);
  const [cfg, setCfg] = useState<LiveHudOverlaySettings>(defaultLiveHudOverlay);
  const [ready, setReady] = useState(false);
  /** Explicit layout preview from Settings (Show / Interactive). Never auto-stub. */
  const [preview, setPreview] = useState(false);
  /** Pixel offset applied via transform while dragging (left/top stay put). */
  const [dragUi, setDragUi] = useState<{
    id: OverlayWidgetId;
    dx: number;
    dy: number;
  } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const saveTimer = useRef(0);
  const hudRef = useRef(hud);
  hudRef.current = hud;

  useEffect(() => {
    document.documentElement.classList.add("is-overlay-window");
    return () => {
      document.documentElement.classList.remove("is-overlay-window");
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const s = await api.getSettings();
        if (cancelled) return;
        setCfg(normalizeLiveHudOverlay(s.overlays?.liveHudOverlay));
        const v = await api.ddragonVersion();
        setDdragonVersion(v.version, v.cdnBase);
        const champs = (await api.ddragonChampions()) as {
          data?: Record<string, { key?: string; id?: string; name?: string }>;
        };
        if (champs?.data) setChampionIdMap(champs.data);
        await loadDdragonGameData(v.version);
      } catch {
        /* offline */
      }
      if (!cancelled) setReady(true);
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Wait for boot (champion id map + CDN version) before fetching spell filenames.
    if (!ready || !hud.championId) return;
    void loadChampionAbilities(hud.championId);
  }, [ready, hud.championId]);

  useEffect(() => {
    let trackingActive = true;
    let previewOn = false;
    const unsubs = [
      listen<OverlayHudPayload>(OVERLAY_HUD_EVENT, (ev) => {
        if (!trackingActive && !previewOn) return;
        setHud(ev.payload ?? emptyPayload());
      }),
      listen<LiveHudOverlaySettings>(OVERLAY_SETTINGS_EVENT, (ev) => {
        if (dragRef.current) return;
        setCfg(normalizeLiveHudOverlay(ev.payload));
      }),
      listen<{ preview?: boolean }>(OVERLAY_PREVIEW_EVENT, (ev) => {
        previewOn = Boolean(ev.payload?.preview);
        setPreview(previewOn);
      }),
      listen<{ active?: boolean }>(OVERLAY_TRACKING_EVENT, (ev) => {
        trackingActive = Boolean(ev.payload?.active);
      }),
    ];
    return () => {
      unsubs.forEach((p) => p.then((u) => u()));
    };
  }, []);

  const persistHud = useCallback(async (nextHud: LiveHudOverlaySettings) => {
    const normalized = normalizeLiveHudOverlay(nextHud);
    try {
      const s = await api.getSettings();
      const next = {
        ...s,
        overlays: { liveHudOverlay: normalized },
      };
      await api.saveSettings(next);
      await emit(OVERLAY_LAYOUT_EVENT, normalized);
    } catch {
      /* ignore */
    }
  }, []);

  const onDragStart = useCallback(
    (id: OverlayWidgetId, e: ReactPointerEvent) => {
      if (cfgRef.current.interactionMode !== "interactive") return;
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const w = cfgRef.current.widgets[id];
      const el = e.currentTarget as HTMLElement;
      const rect = el.getBoundingClientRect();
      dragRef.current = {
        id,
        startX: e.clientX,
        startY: e.clientY,
        originX: w.x,
        originY: w.y,
        dx: 0,
        dy: 0,
        elW: rect.width,
        elH: rect.height,
      };
      setDragUi({ id, dx: 0, dy: 0 });
      el.setPointerCapture(e.pointerId);
    },
    [],
  );

  useEffect(() => {
    function onMove(e: PointerEvent) {
      const drag = dragRef.current;
      if (!drag) return;
      const clamped = clampWidgetPlacement(
        drag.originX,
        drag.originY,
        e.clientX - drag.startX,
        e.clientY - drag.startY,
        drag.elW,
        drag.elH,
      );
      drag.dx = clamped.dx;
      drag.dy = clamped.dy;
      setDragUi({ id: drag.id, dx: clamped.dx, dy: clamped.dy });
    }

    function onUp() {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;

      const { x, y } = clampWidgetPlacement(
        drag.originX,
        drag.originY,
        drag.dx,
        drag.dy,
        drag.elW,
        drag.elH,
      );

      setDragUi(null);
      setCfg((prev) => {
        const next = normalizeLiveHudOverlay({
          ...prev,
          widgets: {
            ...prev.widgets,
            [drag.id]: { ...prev.widgets[drag.id], x, y },
          },
        });
        cfgRef.current = next;
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => {
          void persistHud(next);
        }, 80);
        return next;
      });
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.clearTimeout(saveTimer.current);
    };
  }, [persistHud]);

  async function exitInteractive() {
    const next = normalizeLiveHudOverlay({
      ...cfgRef.current,
      interactionMode: "clickThrough",
    });
    setCfg(next);
    cfgRef.current = next;
    try {
      await api.setOverlayInteraction(LIVE_HUD_OVERLAY_ID, "clickThrough");
    } catch {
      /* ignore */
    }
    await persistHud(next);

    // Leave layout preview; hide stub HUD unless a live game is active.
    setPreview(false);
    try {
      await setOverlayPreview(false);
    } catch {
      /* ignore */
    }
    if (!hudRef.current.inGame || !next.enabled) {
      try {
        await api.hideOverlay(LIVE_HUD_OVERLAY_ID);
      } catch {
        /* ignore */
      }
    }
  }

  const interactive = cfg.interactionMode === "interactive";
  const showTitles = cfg.showTitles !== false;
  const showSample = ready && preview && !hud.inGame;
  const showLive = ready && hud.inGame;
  const showWidgets = showSample || showLive;
  const payload = showSample ? sampleOverlayHudPayload() : hud;

  const offsetFor = (id: OverlayWidgetId) =>
    dragUi?.id === id ? { dx: dragUi.dx, dy: dragUi.dy } : null;

  // Keep widgets fully on-screen when titles / content resize them.
  useEffect(() => {
    if (!showWidgets) return;
    let clampTimer = 0;
    const runClamp = () => {
      if (dragRef.current) return;
      setCfg((prev) => {
        const next = clampAllWidgetPositions(prev);
        if (next === prev) return prev;
        cfgRef.current = next;
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => {
          void persistHud(next);
        }, 120);
        return next;
      });
    };
    const ro = new ResizeObserver(() => {
      window.clearTimeout(clampTimer);
      clampTimer = window.setTimeout(runClamp, 32);
    });
    const observe = () => {
      for (const id of WIDGET_IDS) {
        const el = document.querySelector(`[data-ov-widget="${id}"]`);
        if (el) ro.observe(el);
      }
      runClamp();
    };
    const raf = window.requestAnimationFrame(observe);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(clampTimer);
      ro.disconnect();
    };
  }, [
    showWidgets,
    showTitles,
    persistHud,
    cfg.widgets.skill.enabled,
    cfg.widgets.build.enabled,
    cfg.widgets.gold.enabled,
    cfg.widgets.stacks.enabled,
    cfg.widgets.build.layout,
    cfg.widgets.build.showAlternatives,
    hud.stacks.active,
  ]);

  return (
    <div
      className={`live-overlay-root${interactive ? " is-interactive" : ""}`}
      data-overlay={LIVE_HUD_OVERLAY_ID}
    >
      {interactive ? (
        <>
          <div className="live-ov-edit-banner">
            Drag widgets - close when done
          </div>
          <button
            type="button"
            className="live-ov-close"
            aria-label="Exit interactive mode"
            onClick={() => void exitInteractive()}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.25"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </>
      ) : null}
      {showWidgets ? (
        <>
          <AbilityWidget
            cfg={cfg.widgets.skill}
            payload={payload}
            showTitle={showTitles}
            borderRadius={cfg.borderRadius ?? 10}
            interactive={interactive}
            dragging={dragUi?.id === "skill"}
            dragOffset={offsetFor("skill")}
            onDragStart={onDragStart}
            cdnReady={ready}
          />
          <BuildWidget
            cfg={cfg.widgets.build}
            payload={payload}
            showTitle={showTitles}
            borderRadius={cfg.borderRadius ?? 10}
            interactive={interactive}
            dragging={dragUi?.id === "build"}
            dragOffset={offsetFor("build")}
            onDragStart={onDragStart}
          />
          <GoldWidget
            cfg={cfg.widgets.gold}
            payload={payload}
            showTitle={showTitles}
            borderRadius={cfg.borderRadius ?? 10}
            interactive={interactive}
            dragging={dragUi?.id === "gold"}
            dragOffset={offsetFor("gold")}
            onDragStart={onDragStart}
          />
          <StacksWidget
            cfg={cfg.widgets.stacks}
            payload={payload}
            showTitle={showTitles}
            borderRadius={cfg.borderRadius ?? 10}
            interactive={interactive}
            dragging={dragUi?.id === "stacks"}
            dragOffset={offsetFor("stacks")}
            onDragStart={onDragStart}
          />
        </>
      ) : null}
    </div>
  );
}

export function resetOverlayPositions(
  cfg: LiveHudOverlaySettings,
): LiveHudOverlaySettings {
  return {
    ...cfg,
    widgets: {
      skill: {
        ...cfg.widgets.skill,
        x: defaultOverlayWidget("skill").x,
        y: defaultOverlayWidget("skill").y,
      },
      build: {
        ...cfg.widgets.build,
        x: defaultOverlayWidget("build").x,
        y: defaultOverlayWidget("build").y,
      },
      gold: {
        ...cfg.widgets.gold,
        x: defaultOverlayWidget("gold").x,
        y: defaultOverlayWidget("gold").y,
      },
      stacks: {
        ...cfg.widgets.stacks,
        x: defaultOverlayWidget("stacks").x,
        y: defaultOverlayWidget("stacks").y,
      },
    },
  };
}
