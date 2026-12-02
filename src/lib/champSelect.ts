type ChampSelectAction = {
  type?: string;
  completed?: boolean;
  championId?: number;
  isAllyAction?: boolean;
  actorCellId?: number;
  isInProgress?: boolean;
};

type DisplayedChampion = {
  championId: number;
  /** True when showing hover/intent, not a locked pick. */
  isHover: boolean;
};

type LocalPlayerPick = {
  cellId: number;
  championId: number;
  isHover: boolean;
  /** UI role from assignedPosition (TOP/JUNGLE/MID/ADC/SUPPORT). */
  role: string;
  /** Scraper / API role (TOP/JUNGLE/MIDDLE/BOTTOM/UTILITY). */
  apiRole: string;
  spell1Id: number;
  spell2Id: number;
};

/** Map UI roles onto Match-V5 / scraper role keys. */
export function uiRoleToApiRole(role: string): string {
  switch (role.toUpperCase()) {
    case "MID":
      return "MIDDLE";
    case "ADC":
      return "BOTTOM";
    case "SUPPORT":
      return "UTILITY";
    default:
      return role.toUpperCase();
  }
}

export type BanEntry = {
  championId: number;
  isHover: boolean;
};

type BanSide = {
  ally: BanEntry[];
  enemy: BanEntry[];
};

type ChampSelectTimer = {
  /** Milliseconds left in the current phase at `internalNowInEpochMs`. */
  adjustedTimeLeftInPhase: number;
  totalTimeInPhase: number;
  phase: string;
  isInfinite: boolean;
  /** LCU wall-clock stamp for the timer snapshot (epoch ms). */
  internalNowInEpochMs: number | null;
};

/** Remaining ms for an LCU timer snapshot at `now`. */
export function timerRemainingMs(
  timer: ChampSelectTimer,
  now = Date.now(),
): number {
  if (timer.isInfinite) return timer.adjustedTimeLeftInPhase;
  const anchor = timer.internalNowInEpochMs ?? now;
  return Math.max(0, timer.adjustedTimeLeftInPhase - (now - anchor));
}

/** LCU `session.timer` — used for the champ-select countdown. */
export function extractTimer(
  session: Record<string, unknown> | null,
): ChampSelectTimer | null {
  if (!session) return null;
  const timer = session.timer as Record<string, unknown> | undefined;
  if (!timer || typeof timer !== "object") return null;
  const adjusted = Number(timer.adjustedTimeLeftInPhase ?? NaN);
  if (!Number.isFinite(adjusted)) return null;
  const stamped = Number(timer.internalNowInEpochMs ?? NaN);
  return {
    adjustedTimeLeftInPhase: Math.max(0, adjusted),
    totalTimeInPhase: Math.max(0, Number(timer.totalTimeInPhase ?? 0)),
    phase: String(timer.phase ?? ""),
    isInfinite: Boolean(timer.isInfinite),
    internalNowInEpochMs: Number.isFinite(stamped) ? stamped : null,
  };
}

function flattenActions(actions: unknown): ChampSelectAction[] {
  if (!Array.isArray(actions)) return [];
  const out: ChampSelectAction[] = [];
  for (const group of actions) {
    if (Array.isArray(group)) {
      for (const a of group) out.push(a as ChampSelectAction);
    } else if (group && typeof group === "object") {
      out.push(group as ChampSelectAction);
    }
  }
  return out;
}

/** Cell IDs whose pick action is currently in progress. */
export function activePickCellIds(
  session: Record<string, unknown> | null,
): Set<number> {
  const out = new Set<number>();
  if (!session) return out;
  for (const action of flattenActions(session.actions)) {
    if (action.type !== "pick") continue;
    if (action.completed) continue;
    if (action.isInProgress !== true) continue;
    const cellId = Number(action.actorCellId);
    if (Number.isFinite(cellId)) out.add(cellId);
  }
  return out;
}

/**
 * Locked pick (`championId`), else hover from in-progress pick action,
 * else planning `championPickIntent`.
 */
export function resolveDisplayedChampion(
  entry: Record<string, unknown>,
  session: Record<string, unknown> | null,
): DisplayedChampion {
  const locked = Number(entry.championId ?? 0);
  if (locked > 0) return { championId: locked, isHover: false };

  const cellId = Number(entry.cellId ?? NaN);
  if (Number.isFinite(cellId) && session) {
    for (const action of flattenActions(session.actions)) {
      if (action.type !== "pick") continue;
      if (action.completed) continue;
      if (Number(action.actorCellId) !== cellId) continue;
      const hoverId = Number(action.championId ?? 0);
      if (hoverId > 0) return { championId: hoverId, isHover: true };
    }
  }

  const intent = Number(entry.championPickIntent ?? 0);
  if (intent > 0) return { championId: intent, isHover: true };

  return { championId: 0, isHover: false };
}

function pushBan(
  list: BanEntry[],
  seen: Set<number>,
  championId: number,
  isHover: boolean,
) {
  if (!championId || championId <= 0 || seen.has(championId)) return;
  seen.add(championId);
  list.push({ championId, isHover });
}

/**
 * Local player's hover/pick + assigned role from champ-select session.
 */
export function resolveLocalPlayerPick(
  session: Record<string, unknown> | null,
  normalizeRole: (raw: string | null | undefined) => string,
): LocalPlayerPick | null {
  if (!session) return null;
  const cellId = Number(session.localPlayerCellId ?? NaN);
  if (!Number.isFinite(cellId)) return null;
  const myTeam = (session.myTeam as unknown[]) ?? [];
  const entry = myTeam.find((row) => {
    const e = row as Record<string, unknown>;
    return Number(e.cellId) === cellId;
  }) as Record<string, unknown> | undefined;
  if (!entry) return null;

  const { championId, isHover } = resolveDisplayedChampion(entry, session);
  const role = normalizeRole(String(entry.assignedPosition ?? ""));
  return {
    cellId,
    championId,
    isHover,
    role,
    apiRole: uiRoleToApiRole(role),
    spell1Id: Number(entry.spell1Id ?? 0),
    spell2Id: Number(entry.spell2Id ?? 0),
  };
}

/** Locked bans + in-progress ban hovers (`bans.*` and ban actions). */
export function extractBans(session: Record<string, unknown> | null): BanSide {
  if (!session) return { ally: [], enemy: [] };

  const bans = (session.bans as {
    myTeamBans?: number[];
    theirTeamBans?: number[];
  }) ?? {};

  const ally: BanEntry[] = [];
  const enemy: BanEntry[] = [];
  const allySeen = new Set<number>();
  const enemySeen = new Set<number>();

  for (const id of bans.myTeamBans ?? []) {
    pushBan(ally, allySeen, Number(id), false);
  }
  for (const id of bans.theirTeamBans ?? []) {
    pushBan(enemy, enemySeen, Number(id), false);
  }

  const actions = flattenActions(session.actions);
  for (const action of actions) {
    if (action.type !== "ban" || !action.completed) continue;
    const id = Number(action.championId ?? 0);
    if (action.isAllyAction) pushBan(ally, allySeen, id, false);
    else pushBan(enemy, enemySeen, id, false);
  }

  // Hovered (not yet locked) bans — dimmed in the ban strip.
  for (const action of actions) {
    if (action.type !== "ban" || action.completed) continue;
    const id = Number(action.championId ?? 0);
    if (id <= 0) continue;
    if (action.isAllyAction) pushBan(ally, allySeen, id, true);
    else pushBan(enemy, enemySeen, id, true);
  }

  return { ally, enemy };
}
