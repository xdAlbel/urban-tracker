export type InteractionMode = "clickThrough" | "interactive";

export type OverlayWidgetId = "skill" | "build" | "gold";

export type OverlayBuildLayout = "horizontal" | "vertical";

export type OverlayWidgetSettings = {
  enabled: boolean;
  /** Percent of overlay width (0–100). */
  x: number;
  /** Percent of overlay height (0–100). */
  y: number;
  /** Panel background hex, e.g. #0e1116. */
  background: string;
  /** Panel opacity 0–100 (icons stay fully opaque). */
  opacity: number;
  /** Build widget only. */
  layout?: OverlayBuildLayout;
  /** Build widget: show alt options above each step primary. */
  showAlternatives?: boolean;
  /** Gold widget: base font size in px. */
  fontSize?: number;
};

export type LiveHudOverlaySettings = {
  enabled: boolean;
  interactionMode: InteractionMode;
  widgets: {
    skill: OverlayWidgetSettings;
    build: OverlayWidgetSettings;
    gold: OverlayWidgetSettings;
  };
};

/** @deprecated Prefer LiveHudOverlaySettings; kept for Record typing. */
export type OverlaySettings = LiveHudOverlaySettings;

export const LIVE_HUD_OVERLAY_ID = "liveHudOverlay";

export function defaultOverlayWidget(
  id: OverlayWidgetId,
): OverlayWidgetSettings {
  switch (id) {
    case "skill":
      return {
        enabled: true,
        x: 38,
        y: 6,
        background: "#0e1116",
        opacity: 70,
      };
    case "build":
      return {
        enabled: true,
        x: 32,
        y: 86,
        background: "#0e1116",
        opacity: 70,
        layout: "horizontal",
        showAlternatives: true,
      };
    case "gold":
      return {
        enabled: true,
        x: 1.5,
        y: 28,
        background: "#0e1116",
        opacity: 70,
        fontSize: 16,
      };
  }
}

export function defaultLiveHudOverlay(): LiveHudOverlaySettings {
  return {
    enabled: false,
    interactionMode: "clickThrough",
    widgets: {
      skill: defaultOverlayWidget("skill"),
      build: defaultOverlayWidget("build"),
      gold: defaultOverlayWidget("gold"),
    },
  };
}

/** Merge stored overlay config with defaults (handles older saves). */
export function normalizeLiveHudOverlay(
  raw: Partial<LiveHudOverlaySettings> | null | undefined,
): LiveHudOverlaySettings {
  const base = defaultLiveHudOverlay();
  if (!raw || typeof raw !== "object") return base;
  const widgets = raw.widgets ?? base.widgets;
  return {
    enabled: Boolean(raw.enabled),
    interactionMode:
      raw.interactionMode === "interactive" ? "interactive" : "clickThrough",
    widgets: {
      skill: {
        ...base.widgets.skill,
        ...(widgets.skill ?? {}),
        opacity: clampOpacity(widgets.skill?.opacity ?? base.widgets.skill.opacity),
        x: clampPct(widgets.skill?.x ?? base.widgets.skill.x),
        y: clampPct(widgets.skill?.y ?? base.widgets.skill.y),
      },
      build: {
        ...base.widgets.build,
        ...(widgets.build ?? {}),
        opacity: clampOpacity(widgets.build?.opacity ?? base.widgets.build.opacity),
        x: clampPct(widgets.build?.x ?? base.widgets.build.x),
        y: clampPct(widgets.build?.y ?? base.widgets.build.y),
        layout:
          widgets.build?.layout === "vertical" ? "vertical" : "horizontal",
        showAlternatives:
          widgets.build?.showAlternatives !== undefined
            ? Boolean(widgets.build.showAlternatives)
            : (base.widgets.build.showAlternatives ?? true),
      },
      gold: {
        ...base.widgets.gold,
        ...(widgets.gold ?? {}),
        opacity: clampOpacity(widgets.gold?.opacity ?? base.widgets.gold.opacity),
        x: clampPct(widgets.gold?.x ?? base.widgets.gold.x),
        y: clampPct(widgets.gold?.y ?? base.widgets.gold.y),
        fontSize: clampFontSize(
          widgets.gold?.fontSize ?? base.widgets.gold.fontSize ?? 16,
        ),
      },
    },
  };
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  // Soft bound only - LiveOverlay size-clamps so the whole widget stays on-screen.
  return Math.max(0, Math.min(100, n));
}

function clampOpacity(n: number): number {
  if (!Number.isFinite(n)) return 70;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function clampFontSize(n: number): number {
  if (!Number.isFinite(n)) return 16;
  return Math.max(10, Math.min(28, Math.round(n)));
}

export type AppSettings = {
  riotApiKey: string;
  region: string;
  routing: string;
  livePollMs: number;
  leagueInstallPath: string;
  overlays: {
    liveHudOverlay: LiveHudOverlaySettings;
  };
  /** Urban Stats API base URL (local or https://urbanstats.lol). */
  urbanApiBaseUrl: string;
  /** Shared write key sent as x-api-key. */
  urbanApiKey: string;
  /** Auto-apply top recommended rune page in champ select. */
  autoImportRunes: boolean;
  /** Auto-apply top recommended summoner pair in champ select. */
  autoImportSummoners: boolean;
};

export type NavId = "session" | "settings" | "profile";

export type SummonerInfo = {
  displayName?: string;
  gameName?: string;
  tagLine?: string;
  profileIconId?: number;
  puuid?: string;
  summonerLevel?: number;
};

export type LcuStatus = {
  connected?: boolean;
  port?: number;
  wsRunning?: boolean;
  summoner?: SummonerInfo | null;
  champSelect?: Record<string, unknown> | null;
  currentRunes?: Record<string, unknown> | null;
  phase?: string;
  lobby?: unknown;
  lobbyMemberCount?: number;
};

export function summonerRiotId(summoner: SummonerInfo | null | undefined): {
  gameName: string;
  tagLine: string;
} | null {
  if (!summoner) return null;
  if (summoner.gameName?.trim() && summoner.tagLine?.trim()) {
    return {
      gameName: summoner.gameName.trim(),
      tagLine: summoner.tagLine.trim(),
    };
  }
  const display = summoner.displayName ?? "";
  const hash = display.lastIndexOf("#");
  if (hash > 0) {
    const gameName = display.slice(0, hash).trim();
    const tagLine = display.slice(hash + 1).trim();
    if (gameName && tagLine) return { gameName, tagLine };
  }
  return null;
}

export function summonerDisplayName(summoner: SummonerInfo | null | undefined): string {
  if (!summoner) return "Not signed in";
  const id = summonerRiotId(summoner);
  if (id) return `${id.gameName}#${id.tagLine}`;
  if (summoner.displayName?.trim()) return summoner.displayName.trim();
  if (summoner.gameName?.trim()) return summoner.gameName.trim();
  return "Signed in";
}

function pickDefined(s: SummonerInfo): Partial<SummonerInfo> {
  const out: Partial<SummonerInfo> = {};
  if (s.displayName?.trim()) out.displayName = s.displayName.trim();
  if (s.gameName?.trim()) out.gameName = s.gameName.trim();
  if (s.tagLine?.trim()) out.tagLine = s.tagLine.trim();
  if (s.profileIconId != null && Number(s.profileIconId) >= 0) {
    out.profileIconId = Number(s.profileIconId);
  }
  if (s.puuid?.trim()) out.puuid = s.puuid.trim();
  if (s.summonerLevel != null && Number(s.summonerLevel) > 0) {
    out.summonerLevel = Number(s.summonerLevel);
  }
  return out;
}

export function hasSummonerIdentity(s: SummonerInfo | null | undefined): boolean {
  if (!s) return false;
  return Boolean(
    s.puuid?.trim() ||
      s.gameName?.trim() ||
      s.displayName?.trim() ||
      summonerRiotId(s),
  );
}

/** Merge LCU summoner updates so partial/empty payloads cannot wipe identity. */
export function mergeSummoner(
  prev: SummonerInfo | null,
  next: SummonerInfo | null | undefined,
): SummonerInfo | null {
  if (next == null) return prev;
  const patch = pickDefined(next);
  if (Object.keys(patch).length === 0) return prev;
  if (!prev) return patch;
  return { ...prev, ...patch };
}
