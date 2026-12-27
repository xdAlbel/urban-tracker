export type InteractionMode = "clickThrough" | "interactive";

export type OverlayWidgetId = "skill" | "build" | "gold" | "stacks";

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
  /** Left-aligned widget titles on the Live HUD. */
  showTitles: boolean;
  /** Corner radius in px applied to all Live HUD panels (0–24). */
  borderRadius: number;
  widgets: {
    skill: OverlayWidgetSettings;
    build: OverlayWidgetSettings;
    gold: OverlayWidgetSettings;
    stacks: OverlayWidgetSettings;
  };
};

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
    case "stacks":
      return {
        enabled: true,
        x: 82,
        y: 28,
        background: "#0e1116",
        opacity: 70,
        fontSize: 16,
      };
  }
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

export function defaultLiveHudOverlay(): LiveHudOverlaySettings {
  return {
    enabled: false,
    interactionMode: "clickThrough",
    showTitles: true,
    borderRadius: 10,
    widgets: {
      skill: defaultOverlayWidget("skill"),
      build: defaultOverlayWidget("build"),
      gold: defaultOverlayWidget("gold"),
      stacks: defaultOverlayWidget("stacks"),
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
  // Migrate older per-widget radius → global.
  const legacyRadius =
    (raw as { borderRadius?: number }).borderRadius ??
    (widgets.skill as { borderRadius?: number } | undefined)?.borderRadius ??
    (widgets.build as { borderRadius?: number } | undefined)?.borderRadius ??
    (widgets.gold as { borderRadius?: number } | undefined)?.borderRadius;
  return {
    enabled: Boolean(raw.enabled),
    interactionMode:
      raw.interactionMode === "interactive" ? "interactive" : "clickThrough",
    showTitles: raw.showTitles !== false,
    borderRadius: clampRadius(legacyRadius ?? base.borderRadius),
    widgets: {
      skill: {
        enabled: Boolean(widgets.skill?.enabled ?? base.widgets.skill.enabled),
        background:
          widgets.skill?.background ?? base.widgets.skill.background,
        opacity: clampOpacity(widgets.skill?.opacity ?? base.widgets.skill.opacity),
        x: clampPct(widgets.skill?.x ?? base.widgets.skill.x),
        y: clampPct(widgets.skill?.y ?? base.widgets.skill.y),
      },
      build: {
        enabled: Boolean(widgets.build?.enabled ?? base.widgets.build.enabled),
        background:
          widgets.build?.background ?? base.widgets.build.background,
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
        enabled: Boolean(widgets.gold?.enabled ?? base.widgets.gold.enabled),
        background:
          widgets.gold?.background ?? base.widgets.gold.background,
        opacity: clampOpacity(widgets.gold?.opacity ?? base.widgets.gold.opacity),
        x: clampPct(widgets.gold?.x ?? base.widgets.gold.x),
        y: clampPct(widgets.gold?.y ?? base.widgets.gold.y),
        fontSize: clampFontSize(
          widgets.gold?.fontSize ?? base.widgets.gold.fontSize ?? 16,
        ),
      },
      stacks: {
        enabled: Boolean(
          widgets.stacks?.enabled ?? base.widgets.stacks.enabled,
        ),
        background:
          widgets.stacks?.background ?? base.widgets.stacks.background,
        opacity: clampOpacity(
          widgets.stacks?.opacity ?? base.widgets.stacks.opacity,
        ),
        x: clampPct(widgets.stacks?.x ?? base.widgets.stacks.x),
        y: clampPct(widgets.stacks?.y ?? base.widgets.stacks.y),
        fontSize: clampFontSize(
          widgets.stacks?.fontSize ?? base.widgets.stacks.fontSize ?? 16,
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

function clampRadius(n: number | undefined): number {
  if (n == null || !Number.isFinite(n)) return 10;
  return Math.max(0, Math.min(24, Math.round(n)));
}

function clampFontSize(n: number): number {
  if (!Number.isFinite(n)) return 16;
  return Math.max(10, Math.min(28, Math.round(n)));
}

export type AppSettings = {
  region: string;
  routing: string;
  livePollMs: number;
  leagueInstallPath: string;
  overlays: {
    liveHudOverlay: LiveHudOverlaySettings;
  };
  /** Urban Stats API base URL (local or https://api.urbanstats.lol). */
  urbanApiBaseUrl: string;
  /** Shared write key sent as x-api-key. */
  urbanApiKey: string;
  /** Auto-apply top recommended rune page in champ select. */
  autoImportRunes: boolean;
  /** Auto-apply top recommended summoner pair in champ select. */
  autoImportSummoners: boolean;
  /** Preferred Flash keybind slot (D = spell1, F = spell2). */
  preferredFlashSlot: "D" | "F";
  /**
   * Last known signed-in player from LCU (Riot ID + icon/level).
   * Used so Profile / history work when League is closed. No LCU puuid.
   */
  linkedSummoner: SummonerInfo | null;
};

export type NavId =
  | "session"
  | "tierlist"
  | "draftlab"
  | "climb"
  | "badges"
  | "overlays"
  | "settings"
  | "profile"
  | "champion"
  | "brief";

export type SummonerInfo = {
  displayName?: string;
  gameName?: string;
  tagLine?: string;
  profileIconId?: number;
  puuid?: string;
  summonerLevel?: number;
  region?: string;
};

export type LcuStatus = {
  connected?: boolean;
  port?: number;
  wsRunning?: boolean;
  summoner?: SummonerInfo | null;
  champSelect?: Record<string, unknown> | null;
  phase?: string;
  lobby?: unknown;
  lobbyMemberCount?: number;
  /** From LCU region-locale (e.g. "EUW" / "euw"). */
  platformRegion?: string | null;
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

/**
 * Snapshot safe to persist for offline Profile / match history.
 * Prefer Riot ID (name#tag); omit LCU puuid (not Match-V5 / Account-V1 safe).
 */
export function linkedSummonerSnapshot(
  summoner: SummonerInfo | null | undefined,
): SummonerInfo | null {
  const id = summonerRiotId(summoner);
  if (!id) return null;
  const out: SummonerInfo = {
    gameName: id.gameName,
    tagLine: id.tagLine,
    displayName: `${id.gameName}#${id.tagLine}`,
  };
  if (summoner?.profileIconId != null && summoner.profileIconId > 0) {
    out.profileIconId = summoner.profileIconId;
  }
  if (summoner?.summonerLevel != null && summoner.summonerLevel > 0) {
    out.summonerLevel = summoner.summonerLevel;
  }
  return out;
}

export function linkedSummonerKey(
  s: SummonerInfo | null | undefined,
): string {
  const id = summonerRiotId(s);
  if (!id) return "";
  return `${id.gameName}#${id.tagLine}|${s?.profileIconId ?? ""}|${s?.summonerLevel ?? ""}`;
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
