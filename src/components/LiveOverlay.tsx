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
  /** Widget size at drag start — used to keep the panel fully on-screen. */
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
  dragOffset: { dx: number; dy: number } | null,
): CSSProperties {
  const a = Math.max(0, Math.min(100, cfg.opacity)) / 100;
  return {
    left: `${cfg.x}%`,
    top: `${cfg.y}%`,
    background: widgetPanelBackground(cfg.background, cfg.opacity),
    borderColor: a <= 0 ? "transparent" : `rgba(255, 255, 255, ${0.08 * a})`,
    boxShadow:
      a <= 0 ? "none" : `0 8px 28px rgba(0, 0, 0, ${0.35 * a})`,
    ...(dragOffset
      ? { transform: `translate(${dragOffset.dx}px, ${dragOffset.dy}px)` }
      : undefined),
  };
}

function SkillIcon({
  championId,
  letter,
  size,
  dim,
}: {
  championId: number;
  letter: string | null;
  size: number;
  dim?: boolean;
}) {
  if (!letter) {
    return (
      <span
        className="live-ov-skill-empty"
        style={{ width: size, height: size }}
      />
    );
  }
  const src = championId > 0 ? abilityIconUrl(championId, letter) : "";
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

function AbilityWidget({
  cfg,
  payload,
  interactive,
  dragging,
  dragOffset,
  onDragStart,
}: {
  cfg: OverlayWidgetSettings;
  payload: OverlayHudPayload;
  interactive: boolean;
  dragging: boolean;
  dragOffset: { dx: number; dy: number } | null;
  onDragStart: (id: OverlayWidgetId, e: ReactPointerEvent) => void;
}) {
  if (!cfg.enabled) return null;
  return (
    <div
      className={`live-ov-widget live-ov-skill${interactive ? " is-interactive" : ""}${dragging ? " is-dragging" : ""}`}
      style={panelStyle(cfg, dragOffset)}
      onPointerDown={(e) => onDragStart("skill", e)}
      onDragStart={(e) => e.preventDefault()}
    >
      <SkillIcon
        championId={payload.championId}
        letter={payload.skill.last}
        size={36}
        dim
      />
      <SkillIcon
        championId={payload.championId}
        letter={payload.skill.current}
        size={52}
      />
      <SkillIcon
        championId={payload.championId}
        letter={payload.skill.next}
        size={36}
        dim
      />
    </div>
  );
}

const SKILL_SIDE_SIZE = 36;
const SKILL_CURRENT_SIZE = 52;
const ALT_SIZE = 22;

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
  const alts =
    showAlts && step && step.altIds.length > 0 ? (
      <div className="live-ov-build-alts">
        {step.altIds.map((altId) => (
          <span className="live-ov-item is-alt" key={`alt-${altId}`}>
            <ItemIconImg itemId={altId} size={ALT_SIZE} />
          </span>
        ))}
      </div>
    ) : showAlts ? (
      <div className="live-ov-build-alts is-empty" aria-hidden />
    ) : null;

  if (!step) {
    return (
      <div
        className={`live-ov-build-step is-${kind}${vertical ? " is-vertical-slot" : ""}`}
      >
        {!vertical ? alts : null}
        <div className="live-ov-build-primary">
          <span
            className="live-ov-item is-empty"
            style={{ width: primarySize, height: primarySize }}
          />
        </div>
        {vertical ? alts : null}
      </div>
    );
  }

  return (
    <div
      className={`live-ov-build-step is-${kind}${vertical ? " is-vertical-slot" : ""}`}
    >
      {!vertical ? alts : null}
      <div className="live-ov-build-primary">
        {step.primaryIds.map((primaryId, pi) => (
          <span
            key={`p-${primaryId}-${pi}`}
            className={`live-ov-item${owned ? " is-owned" : ""}${isCurrent && !owned ? " is-current" : ""}${isUpcoming ? " is-dim" : ""}`}
          >
            <ItemIconImg itemId={primaryId} size={primarySize} />
          </span>
        ))}
      </div>
      {vertical ? alts : null}
    </div>
  );
}

function BuildWidget({
  cfg,
  payload,
  interactive,
  dragging,
  dragOffset,
  onDragStart,
}: {
  cfg: OverlayWidgetSettings;
  payload: OverlayHudPayload;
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
  // Focus the next purchase; if finished, keep the final step as current.
  let focus = rawNext;
  if (complete) focus = steps.length - 1;
  const lastStep = focus > 0 ? (steps[focus - 1] ?? null) : null;
  const currentStep = steps[focus] ?? null;
  const nextStep =
    focus + 1 < steps.length ? (steps[focus + 1] ?? null) : null;
  const next2Step =
    focus + 2 < steps.length ? (steps[focus + 2] ?? null) : null;

  return (
    <div
      className={`live-ov-widget live-ov-build${vertical ? " is-vertical" : ""}${showAlts ? " has-alts" : ""}${interactive ? " is-interactive" : ""}${dragging ? " is-dragging" : ""}`}
      style={panelStyle(cfg, dragOffset)}
      onPointerDown={(e) => onDragStart("build", e)}
      onDragStart={(e) => e.preventDefault()}
    >
      {steps.length === 0 ? (
        <span className="live-ov-muted">No build</span>
      ) : (
        <>
          <BuildTierSlot
            step={lastStep}
            kind="last"
            showAlts={showAlts}
            vertical={vertical}
            owned
          />
          <BuildTierSlot
            step={currentStep}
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
  );
}

function GoldWidget({
  cfg,
  payload,
  interactive,
  dragging,
  dragOffset,
  onDragStart,
}: {
  cfg: OverlayWidgetSettings;
  payload: OverlayHudPayload;
  interactive: boolean;
  dragging: boolean;
  dragOffset: { dx: number; dy: number } | null;
  onDragStart: (id: OverlayWidgetId, e: ReactPointerEvent) => void;
}) {
  if (!cfg.enabled) return null;
  const team = payload.teamDiff;
  const teamLabel = team === 0 ? "0" : `${team > 0 ? "+" : ""}${team}`;
  const fontSize = cfg.fontSize ?? 16;
  return (
    <div
      className={`live-ov-widget live-ov-gold${interactive ? " is-interactive" : ""}${dragging ? " is-dragging" : ""}`}
      style={{
        ...panelStyle(cfg, dragOffset),
        fontSize: `${fontSize}px`,
      }}
      onPointerDown={(e) => onDragStart("gold", e)}
      onDragStart={(e) => e.preventDefault()}
    >
      <div
        className={`live-ov-gold-team${team > 0 ? " is-up" : team < 0 ? " is-down" : ""}`}
      >
        {teamLabel}
      </div>
      <div className="live-ov-gold-lanes">
        {payload.lanes.map((lane) => {
          const label =
            lane.diff === 0
              ? "0"
              : `${lane.diff > 0 ? "+" : ""}${lane.diff}`;
          return (
            <div className="live-ov-gold-row" key={lane.role}>
              <span className="live-ov-gold-role">{lane.role.slice(0, 3)}</span>
              <span
                className={`live-ov-gold-diff${lane.diff > 0 ? " is-up" : lane.diff < 0 ? " is-down" : ""}`}
              >
                {label}
              </span>
            </div>
          );
        })}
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
    if (!hud.championId) return;
    void loadChampionAbilities(hud.championId);
  }, [hud.championId]);

  useEffect(() => {
    const unsubs = [
      listen<OverlayHudPayload>(OVERLAY_HUD_EVENT, (ev) => {
        setHud(ev.payload ?? emptyPayload());
      }),
      listen<LiveHudOverlaySettings>(OVERLAY_SETTINGS_EVENT, (ev) => {
        if (dragRef.current) return;
        setCfg(normalizeLiveHudOverlay(ev.payload));
      }),
      listen<{ preview?: boolean }>(OVERLAY_PREVIEW_EVENT, (ev) => {
        setPreview(Boolean(ev.payload?.preview));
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
  const showSample = ready && preview && !hud.inGame;
  const showLive = ready && hud.inGame;
  const showWidgets = showSample || showLive;
  const payload = showSample ? sampleOverlayHudPayload() : hud;

  const offsetFor = (id: OverlayWidgetId) =>
    dragUi?.id === id ? { dx: dragUi.dx, dy: dragUi.dy } : null;

  return (
    <div
      className={`live-overlay-root${interactive ? " is-interactive" : ""}`}
      data-overlay={LIVE_HUD_OVERLAY_ID}
    >
      {interactive ? (
        <>
          <div className="live-ov-edit-banner">
            Drag widgets — close when done
          </div>
          <button
            type="button"
            className="live-ov-close"
            aria-label="Exit interactive mode"
            onClick={() => void exitInteractive()}
          >
            ×
          </button>
        </>
      ) : null}
      {showWidgets ? (
        <>
          <AbilityWidget
            cfg={cfg.widgets.skill}
            payload={payload}
            interactive={interactive}
            dragging={dragUi?.id === "skill"}
            dragOffset={offsetFor("skill")}
            onDragStart={onDragStart}
          />
          <BuildWidget
            cfg={cfg.widgets.build}
            payload={payload}
            interactive={interactive}
            dragging={dragUi?.id === "build"}
            dragOffset={offsetFor("build")}
            onDragStart={onDragStart}
          />
          <GoldWidget
            cfg={cfg.widgets.gold}
            payload={payload}
            interactive={interactive}
            dragging={dragUi?.id === "gold"}
            dragOffset={offsetFor("gold")}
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
    },
  };
}
