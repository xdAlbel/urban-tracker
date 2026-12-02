import {
  assembleBuildSteps,
  assembleSkillPath,
  starterDisplayStacks,
} from "./buildSuggest";
import { uiRoleToApiRole } from "./champSelect";
import {
  championIdFromName,
  itemGold,
  itemIsConsumable,
} from "./ddragon";
import { normalizeRole } from "./matchStats";
import {
  apiRoleToUiRole,
  assignEnemyRoles,
  parseLockedApiRole,
  type EnemyPick,
} from "./roleGuess";
import type { UrbanChampionRecommendations } from "./urbanApi";

const LANE_ORDER = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"] as const;

export type LiveItem = {
  itemID?: number;
  price?: number;
  count?: number;
};

export type LivePlayer = {
  summonerName?: string;
  riotIdGameName?: string;
  riotIdTagLine?: string;
  championName?: string;
  rawChampionName?: string;
  position?: string;
  rawPosition?: string;
  scores?: { creepScore?: number };
  items?: LiveItem[];
  team?: string;
};

export type LiveData = {
  activePlayer?: {
    summonerName?: string;
    level?: number;
  };
  allPlayers?: LivePlayer[];
  gameData?: { gameTime?: number };
};

export type OverlayBuildStep = {
  id: string;
  /** Primary option item ids (starter may include potion stacks). */
  primaryIds: number[];
  /** First item id of each alternate option. */
  altIds: number[];
};

export type OverlayHudPayload = {
  inGame: boolean;
  championId: number;
  level: number;
  skill: {
    last: string | null;
    current: string | null;
    next: string | null;
  };
  /** Recommended build steps (same assembleBuildSteps as live panel). */
  build: { steps: OverlayBuildStep[]; nextIndex: number };
  /** Flat inventory item ids (with duplicates for stacks). */
  items: number[];
  lanes: { role: string; diff: number }[];
  teamDiff: number;
};

type ItemStack = { count: number; unit: number };

type ConsumableGoldTrack = {
  stacks: Map<number, ItemStack>;
  spent: number;
};

/** Mutable gold tracker for overlay bridge (survives Session tab changes). */
export class OverlayGoldTracker {
  private tracks = new Map<string, ConsumableGoldTrack>();
  private lastGameTime = 0;

  clear(): void {
    this.tracks.clear();
    this.lastGameTime = 0;
  }

  /** Call on each live snapshot; resets on remake / leave. */
  noteGameTime(t: number): void {
    if (t < 45 && this.lastGameTime > 90) this.tracks.clear();
    this.lastGameTime = t;
  }

  economyGold(player: LivePlayer, key: string): number {
    const next = itemStacks(player);
    const inv = stacksGold(next);
    let track = this.tracks.get(key);
    if (!track) {
      this.tracks.set(key, { stacks: next, spent: 0 });
      return inv;
    }
    for (const [id, prev] of track.stacks) {
      if (!itemIsConsumable(id)) continue;
      const cur = next.get(id)?.count ?? 0;
      if (cur >= prev.count) continue;
      const unit = prev.unit > 0 ? prev.unit : itemGold(id);
      track.spent += (prev.count - cur) * unit;
    }
    track.stacks = next;
    return inv + track.spent;
  }
}

function stacksGold(stacks: Map<number, ItemStack>): number {
  let total = 0;
  for (const { count, unit } of stacks.values()) total += unit * count;
  return total;
}

function itemStacks(player: LivePlayer | null | undefined): Map<number, ItemStack> {
  const stacks = new Map<number, ItemStack>();
  if (!player?.items?.length) return stacks;
  for (const it of player.items) {
    const id = it.itemID ?? 0;
    if (id <= 0) continue;
    const count = Math.max(1, Number(it.count) || 1);
    const unit =
      typeof it.price === "number" && it.price > 0 ? it.price : itemGold(id);
    const prev = stacks.get(id);
    if (prev) {
      prev.count += count;
      if (unit > 0) prev.unit = unit;
    } else {
      stacks.set(id, { count, unit });
    }
  }
  return stacks;
}

function liveEconomyKey(
  p: LivePlayer,
  enemy: boolean,
  index: number,
): string {
  const riot =
    p.riotIdGameName && p.riotIdTagLine
      ? `${p.riotIdGameName}#${p.riotIdTagLine}`
      : "";
  const name = (riot || p.summonerName || `idx-${index}`).toLowerCase();
  return `${enemy ? "e" : "a"}:${name}`;
}

function liveUiRole(player: LivePlayer): string {
  const raw = normalizeRole(player.position || player.rawPosition || "");
  return raw && raw !== "UNKNOWN" ? raw : "";
}

export function liveApiRole(player: LivePlayer | null): string {
  const raw = player?.position || player?.rawPosition || "";
  const ui = normalizeRole(raw);
  if (ui === "UNKNOWN" || !ui) return "MIDDLE";
  return uiRoleToApiRole(ui);
}

export function findActivePlayer(data: LiveData | null): LivePlayer | null {
  if (!data?.activePlayer?.summonerName || !data.allPlayers) return null;
  return (
    data.allPlayers.find(
      (p) => p.summonerName === data.activePlayer?.summonerName,
    ) ?? null
  );
}

export function inventoryItemIds(player: LivePlayer | null): number[] {
  if (!player?.items?.length) return [];
  const out: number[] = [];
  for (const it of player.items) {
    const id = it.itemID ?? 0;
    if (id <= 0) continue;
    const count = Math.max(1, Number(it.count) || 1);
    for (let i = 0; i < count; i++) out.push(id);
  }
  return out;
}

/** Lane gold diffs (ally − enemy) using inventory + spent consumables. */
export function buildLaneGoldDiffs(
  data: LiveData,
  me: LivePlayer,
  tracker: OverlayGoldTracker,
): { lanes: { role: string; diff: number }[]; teamDiff: number } {
  const players = data.allPlayers ?? [];
  const myTeamId = me.team;
  const allyRaw = myTeamId ? players.filter((p) => p.team === myTeamId) : [];
  const enemyRaw = myTeamId
    ? players.filter((p) => p.team && p.team !== myTeamId)
    : [];

  type EcoRow = {
    key: string;
    role: string;
    champId: number;
    gold: number;
    cellId: number;
  };

  const mapSide = (
    list: LivePlayer[],
    enemy: boolean,
    indexOffset: number,
  ): EcoRow[] =>
    list.map((p, i) => {
      const index = i + indexOffset;
      const key = liveEconomyKey(p, enemy, index);
      const champId =
        championIdFromName(p.championName) ??
        championIdFromName(p.rawChampionName) ??
        0;
      return {
        key,
        role: liveUiRole(p),
        champId,
        gold: tracker.economyGold(p, key),
        cellId: index,
      };
    });

  let allies = mapSide(allyRaw, false, 0);
  let enemies = mapSide(enemyRaw, true, 100);

  const picks: EnemyPick[] = enemies
    .filter((e) => e.champId > 0)
    .map((e) => ({
      cellId: e.cellId,
      championId: e.champId,
      lockedApiRole: parseLockedApiRole(e.role),
    }));
  if (picks.some((p) => !p.lockedApiRole)) {
    const assigned = assignEnemyRoles(picks);
    enemies = enemies.map((e) => {
      if (e.role) return e;
      const apiR = assigned.get(e.cellId);
      if (!apiR) return e;
      return { ...e, role: apiRoleToUiRole(apiR) };
    });
  }

  allies = allies.map((a, index) => {
    if (a.role && (LANE_ORDER as readonly string[]).includes(a.role)) return a;
    return { ...a, role: LANE_ORDER[index] ?? "TOP" };
  });

  type Seat = {
    role: string;
    allyGold: number;
    enemyGold: number;
    hasAlly: boolean;
    hasEnemy: boolean;
  };
  const seats: Seat[] = LANE_ORDER.map((role) => ({
    role,
    allyGold: 0,
    enemyGold: 0,
    hasAlly: false,
    hasEnemy: false,
  }));
  const takenAlly = new Set<string>();
  const takenEnemy = new Set<string>();

  for (const seat of seats) {
    const allyMatch =
      allies.find((p) => p.role === seat.role && !takenAlly.has(p.key)) ?? null;
    const enemyMatch =
      enemies.find((p) => p.role === seat.role && !takenEnemy.has(p.key)) ??
      null;
    if (allyMatch) {
      takenAlly.add(allyMatch.key);
      seat.allyGold = allyMatch.gold;
      seat.hasAlly = true;
    }
    if (enemyMatch) {
      takenEnemy.add(enemyMatch.key);
      seat.enemyGold = enemyMatch.gold;
      seat.hasEnemy = true;
    }
  }

  const allyLeftovers = allies.filter((a) => !takenAlly.has(a.key));
  const enemyLeftovers = enemies.filter((e) => !takenEnemy.has(e.key));
  let ai = 0;
  let ei = 0;
  for (const seat of seats) {
    if (!seat.hasAlly && ai < allyLeftovers.length) {
      const a = allyLeftovers[ai++]!;
      takenAlly.add(a.key);
      seat.allyGold = a.gold;
      seat.hasAlly = true;
    }
    if (!seat.hasEnemy && ei < enemyLeftovers.length) {
      const e = enemyLeftovers[ei++]!;
      takenEnemy.add(e.key);
      seat.enemyGold = e.gold;
      seat.hasEnemy = true;
    }
  }

  const lanes = seats.map((s) => ({
    role: s.role,
    diff: Math.round(s.allyGold - s.enemyGold),
  }));
  const teamDiff = lanes.reduce((sum, l) => sum + l.diff, 0);
  return { lanes, teamDiff };
}

export function skillTriple(
  slots: string[],
  level: number,
): { last: string | null; current: string | null; next: string | null } {
  const lvl = Math.max(0, Math.min(18, Math.floor(level) || 0));
  if (lvl <= 0 || slots.length === 0) {
    return { last: null, current: null, next: null };
  }
  const current = slots[lvl - 1] ?? null;
  const last = lvl >= 2 ? (slots[lvl - 2] ?? null) : null;
  const next = slots[lvl] ?? null;
  return { last, current, next };
}

function flattenStacks(
  stacks: Array<{ id: number; count: number }>,
): number[] {
  const ids: number[] = [];
  for (const { id, count } of stacks) {
    if (id <= 0) continue;
    for (let n = 0; n < Math.max(1, count); n++) ids.push(id);
  }
  return ids;
}

/** Same assembleBuildSteps path as LiveGamePanel, with alts for the overlay. */
export function buildOverlaySteps(
  recs: UrbanChampionRecommendations | null,
): OverlayBuildStep[] {
  if (!recs) return [];
  const steps = assembleBuildSteps(recs);
  const out: OverlayBuildStep[] = [];
  for (const step of steps) {
    const primary =
      step.options.find((o) => o.recommended) ?? step.options[0];
    if (!primary) continue;
    const stacks =
      step.id === "starter"
        ? starterDisplayStacks(
            primary.itemIds,
            step.starterPotionCount ?? 1,
          )
        : primary.itemIds.map((id) => ({ id, count: 1 }));
    const primaryIds = flattenStacks(stacks);
    if (primaryIds.length === 0) continue;
    const altIds: number[] = [];
    for (const opt of step.options) {
      if (opt === primary) continue;
      const first = opt.itemIds[0];
      if (first && first > 0 && !altIds.includes(first)) altIds.push(first);
    }
    out.push({ id: step.id, primaryIds, altIds });
  }
  return out;
}

/**
 * Ids that count as completing a tier: main recommended item (primaryIds[0])
 * or any alternate. Buying any of these advances the tracker.
 */
function stepAcceptIds(step: OverlayBuildStep): number[] {
  const ids: number[] = [];
  const main = step.primaryIds[0];
  if (main && main > 0) ids.push(main);
  for (const id of step.altIds) {
    if (id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Next incomplete step — any suggested item for that tier counts. */
export function nextBuildStepIndex(
  steps: OverlayBuildStep[],
  inventory: number[],
): number {
  const bag = [...inventory];
  for (let i = 0; i < steps.length; i++) {
    const accept = stepAcceptIds(steps[i]!);
    let matched = -1;
    for (const id of accept) {
      const at = bag.indexOf(id);
      if (at >= 0) {
        matched = at;
        break;
      }
    }
    if (matched < 0) return i;
    bag.splice(matched, 1);
  }
  return steps.length;
}

export function buildOverlayHudPayload(
  data: LiveData | null,
  inGame: boolean,
  tracker: OverlayGoldTracker,
  recs: UrbanChampionRecommendations | null,
): OverlayHudPayload {
  if (!inGame || !data) {
    return emptyPayload();
  }
  tracker.noteGameTime(data.gameData?.gameTime ?? 0);
  const me = findActivePlayer(data);
  const championId = me
    ? (championIdFromName(me.championName) ??
        championIdFromName(me.rawChampionName) ??
        0)
    : 0;
  const level = Number(data.activePlayer?.level) || 0;
  const items = inventoryItemIds(me);
  const skillPath = recs ? assembleSkillPath(recs) : null;
  const skill = skillTriple(skillPath?.slots ?? [], level);
  const steps = buildOverlaySteps(recs);
  const nextIndex = nextBuildStepIndex(steps, items);
  const gold = me
    ? buildLaneGoldDiffs(data, me, tracker)
    : { lanes: LANE_ORDER.map((role) => ({ role, diff: 0 })), teamDiff: 0 };

  return {
    inGame: true,
    championId,
    level,
    skill,
    build: { steps, nextIndex },
    items,
    lanes: gold.lanes,
    teamDiff: gold.teamDiff,
  };
}

export function emptyPayload(): OverlayHudPayload {
  return {
    inGame: false,
    championId: 0,
    level: 0,
    skill: { last: null, current: null, next: null },
    build: { steps: [], nextIndex: 0 },
    items: [],
    lanes: LANE_ORDER.map((role) => ({ role, diff: 0 })),
    teamDiff: 0,
  };
}

/** Stable preview for layout editing out of game. */
export function sampleOverlayHudPayload(): OverlayHudPayload {
  return {
    inGame: true,
    championId: 103,
    level: 6,
    skill: { last: "Q", current: "R", next: "W" },
    build: {
      steps: [
        { id: "starter", primaryIds: [1054], altIds: [1055] },
        { id: "boots", primaryIds: [3006], altIds: [3047] },
        { id: "core-1", primaryIds: [3031], altIds: [3036, 3094] },
        { id: "core-2", primaryIds: [3036], altIds: [3072] },
        { id: "core-3", primaryIds: [3072], altIds: [3033] },
      ],
      nextIndex: 2,
    },
    items: [1054, 3006, 2003, 2003],
    lanes: [
      { role: "TOP", diff: 420 },
      { role: "JUNGLE", diff: -180 },
      { role: "MID", diff: 90 },
      { role: "ADC", diff: 250 },
      { role: "SUPPORT", diff: -40 },
    ],
    teamDiff: 540,
  };
}

export function payloadFingerprint(p: OverlayHudPayload): string {
  return JSON.stringify(p);
}

/** Convert hex + 0–100 opacity into CSS rgba background. */
export function widgetPanelBackground(
  hex: string,
  opacityPct: number,
): string {
  const raw = (hex || "#0e1116").replace("#", "").trim();
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw.padEnd(6, "0").slice(0, 6);
  const r = Number.parseInt(full.slice(0, 2), 16) || 14;
  const g = Number.parseInt(full.slice(2, 4), 16) || 17;
  const b = Number.parseInt(full.slice(4, 6), 16) || 22;
  const a = Math.max(0, Math.min(100, opacityPct)) / 100;
  return `rgba(${r},${g},${b},${a})`;
}
