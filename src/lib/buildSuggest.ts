import type {
  UrbanChampionRecommendations,
  UrbanRankedStat,
} from "./urbanApi";

type BuildStepOption = {
  key: string;
  /** One or more item ids for this option (starter sets can be multi-item). */
  itemIds: number[];
  games: number;
  winRate: number;
  recommended: boolean;
  /** Primary option from the top `core_path` spine (shared path games/WR). */
  spine?: boolean;
};

export type BuildStep = {
  id: string;
  label: string;
  options: BuildStepOption[];
  /**
   * Starter step only: Health Potion count to show next to a main starter.
   * 2 when potion appears multiple times in the response and there is only one
   * main starter (excluding Dark Seal / Refillable); otherwise 1.
   */
  starterPotionCount?: number;
};

export type AssembledSkillPath = {
  key: string;
  /** Level-up slots e.g. Q, W, E, R */
  slots: string[];
  priority: string | null;
  games: number;
  winRate: number;
};

function byGamesDesc(a: { games: number; wilson?: number }, b: { games: number; wilson?: number }): number {
  return b.games - a.games || (b.wilson ?? 0) - (a.wilson ?? 0);
}

function parseItemIds(key: string): number[] {
  return key
    .split("-")
    .map((part) => Number(part.trim()))
    .filter((id) => Number.isFinite(id) && id > 0);
}

type RawOption = {
  key: string;
  itemIds: number[];
  games: number;
  winRate: number;
};

const DARK_SEAL = 1082;
const REFILLABLE = 2031;
const HEALTH_POTION = 2003;

function isExcludedStarterCompanion(id: number): boolean {
  return id === HEALTH_POTION || id === REFILLABLE || id === DARK_SEAL;
}

function isOnlyHealthPotion(ids: number[]): boolean {
  return ids.length > 0 && ids.every((id) => id === HEALTH_POTION);
}

/**
 * From the raw starter response: if Health Potion shows up more than once and
 * there is only one other starter item (ignoring Dark Seal / Refillable),
 * mains pair with 2 pots; otherwise 1 pot per main starter.
 * Returns 0 when the response has no Health Potion at all.
 */
function starterPotionDisplayCount(
  starters: UrbanRankedStat[],
): number {
  let potionAppearances = 0;
  const mainIds = new Set<number>();
  for (const stat of starters) {
    const ids = parseItemIds(stat.key);
    const potInKey = ids.filter((id) => id === HEALTH_POTION).length;
    if (potInKey > 0) potionAppearances += potInKey;
    for (const id of ids) {
      if (!isExcludedStarterCompanion(id)) mainIds.add(id);
    }
  }
  if (potionAppearances <= 0) return 0;
  if (potionAppearances >= 2 && mainIds.size === 1) return 2;
  return 1;
}

/**
 * Starter icon stacks for display. Uses response-wide potionCount (0 / 1 / 2).
 * Never turns Seal+Refillable into a Health Potion line.
 */
export function starterDisplayStacks(
  itemIds: number[],
  potionCount = 1,
): Array<{ id: number; count: number }> {
  const others = itemIds.filter((id) => id !== HEALTH_POTION);
  const hasMain = others.some((id) => !isExcludedStarterCompanion(id));
  const rawPots = itemIds.filter((id) => id === HEALTH_POTION).length;
  const stacks = others.map((id) => ({ id, count: 1 }));
  if (!hasMain) return stacks;

  let count = 0;
  if (rawPots >= 2) count = rawPots;
  else if (rawPots === 1) count = Math.max(1, potionCount);
  else if (potionCount > 0) count = potionCount; // attach pots to bare Doran's etc.
  if (count > 0) stacks.push({ id: HEALTH_POTION, count });
  return stacks;
}

type AggBucket = { itemIds: number[]; games: number; wins: number };

function toRawOptions(buckets: Map<string, AggBucket>): RawOption[] {
  return [...buckets.values()]
    .map((b) => ({
      key: b.itemIds.join("-"),
      itemIds: b.itemIds,
      games: b.games,
      winRate: b.games > 0 ? b.wins / b.games : 0,
    }))
    .sort(byGamesDesc);
}

function bumpBucket(
  buckets: Map<string, AggBucket>,
  itemIds: number[],
  games: number,
  wins: number,
): void {
  if (itemIds.length === 0) return;
  const sorted = [...itemIds].sort((a, b) => a - b);
  const key = sorted.join("-");
  const prev = buckets.get(key);
  if (prev) {
    prev.games += games;
    prev.wins += wins;
  } else {
    buckets.set(key, { itemIds: sorted, games, wins });
  }
}

/**
 * Starter: keep Doran's+potion together. If Seal and Refillable both appear
 * anywhere in the starters response, pair them as one starter option.
 * Flex: Seal alone or Refillable alone (when the other is absent from the response).
 */
function starterMainAndFlexCandidates(starters: UrbanRankedStat[]): {
  main: RawOption[];
  flex: RawOption[];
} {
  const starterBuckets = new Map<string, AggBucket>();
  const flexBuckets = new Map<string, AggBucket>();

  let sealAnywhere = false;
  let refillAnywhere = false;
  for (const stat of starters) {
    const ids = parseItemIds(stat.key);
    if (ids.includes(DARK_SEAL)) sealAnywhere = true;
    if (ids.includes(REFILLABLE)) refillAnywhere = true;
  }
  const pairSealRefill = sealAnywhere && refillAnywhere;

  let sealGames = 0;
  let sealWins = 0;
  let refillGames = 0;
  let refillWins = 0;

  for (const stat of starters) {
    const ids = parseItemIds(stat.key);
    if (ids.length === 0) continue;
    const games = Number(stat.games) || 0;
    const wins = Number(stat.wins) || 0;
    const hasSeal = ids.includes(DARK_SEAL);
    const hasRefill = ids.includes(REFILLABLE);

    if (hasSeal) {
      sealGames += games;
      sealWins += wins;
    }
    if (hasRefill) {
      refillGames += games;
      refillWins += wins;
    }

    if (pairSealRefill && (hasSeal || hasRefill)) {
      const rest = ids.filter((id) => id !== DARK_SEAL && id !== REFILLABLE);
      // Don't promote potion-only leftovers into their own starter row.
      if (rest.length > 0 && !isOnlyHealthPotion(rest)) {
        bumpBucket(starterBuckets, rest, games, wins);
      }
      continue;
    }

    if (hasSeal && !hasRefill) {
      const withoutSeal = ids.filter((id) => id !== DARK_SEAL);
      if (withoutSeal.length > 0 && !isOnlyHealthPotion(withoutSeal)) {
        bumpBucket(starterBuckets, withoutSeal, games, wins);
      }
      bumpBucket(flexBuckets, [DARK_SEAL], games, wins);
      continue;
    }

    if (hasRefill && !hasSeal) {
      const withoutRefill = ids.filter((id) => id !== REFILLABLE);
      if (withoutRefill.length > 0 && !isOnlyHealthPotion(withoutRefill)) {
        bumpBucket(starterBuckets, withoutRefill, games, wins);
      }
      bumpBucket(flexBuckets, [REFILLABLE], games, wins);
      continue;
    }

    // Standalone Health Potion is a companion, not its own starter option.
    if (isOnlyHealthPotion(ids)) continue;

    // Doran's + potion, etc. — keep as stored.
    bumpBucket(starterBuckets, ids, games, wins);
  }

  if (pairSealRefill && (sealGames > 0 || refillGames > 0)) {
    // Avoid double-counting separate Seal / Refillable keys — use the larger sample.
    const useSeal = sealGames >= refillGames;
    bumpBucket(
      starterBuckets,
      [DARK_SEAL, REFILLABLE],
      useSeal ? sealGames : refillGames,
      useSeal ? sealWins : refillWins,
    );
  }

  return {
    main: toRawOptions(starterBuckets),
    flex: toRawOptions(flexBuckets),
  };
}

function parseSituational(
  stat: UrbanRankedStat,
): { slot: number; itemId: number } | null {
  const metaSlot = Number(stat.meta?.slot);
  const metaItem = Number(stat.meta?.itemId);
  if (
    Number.isFinite(metaSlot) &&
    metaSlot >= 4 &&
    metaSlot <= 6 &&
    Number.isFinite(metaItem) &&
    metaItem > 0
  ) {
    return { slot: metaSlot, itemId: metaItem };
  }
  const m = /^(\d+):(\d+)$/.exec(stat.key.trim());
  if (!m) return null;
  const slot = Number(m[1]);
  const itemId = Number(m[2]);
  if (
    !Number.isFinite(slot) ||
    slot < 4 ||
    slot > 6 ||
    !Number.isFinite(itemId) ||
    itemId <= 0
  ) {
    return null;
  }
  return { slot, itemId };
}

function overlapsUsed(itemIds: number[], used: Set<number>): boolean {
  return itemIds.some((id) => used.has(id));
}

function markUsed(itemIds: number[], used: Set<number>): void {
  for (const id of itemIds) used.add(id);
}

/**
 * Build step options: primary pick must not reuse items already chosen as
 * primary in earlier steps; alternates may still overlap.
 * `forceSpine` locks candidates[0] as primary even on collision (core path).
 */
function pickStepOptions(
  candidates: RawOption[],
  limit: number,
  usedPrimary: Set<number>,
  opts?: { preferFirst?: boolean; forceSpine?: boolean },
): BuildStepOption[] {
  const preferFirst = opts?.preferFirst ?? false;
  const forceSpine = opts?.forceSpine ?? false;
  const ranked = preferFirst || forceSpine
    ? candidates
    : [...candidates].sort(byGamesDesc);
  const out: BuildStepOption[] = [];
  const seen = new Set<string>();

  const push = (opt: RawOption, recommended: boolean, spine = false) => {
    const key = opt.itemIds.join("-");
    if (seen.has(key)) return false;
    seen.add(key);
    out.push({
      key: opt.key,
      itemIds: opt.itemIds,
      games: opt.games,
      winRate: opt.winRate,
      recommended,
      ...(spine ? { spine: true } : {}),
    });
    return true;
  };

  let primary: RawOption | null = null;
  if (forceSpine) {
    for (const opt of ranked) {
      if (opt.itemIds.length === 0) continue;
      primary = opt;
      break;
    }
  } else {
    for (const opt of ranked) {
      if (opt.itemIds.length === 0) continue;
      if (overlapsUsed(opt.itemIds, usedPrimary)) continue;
      primary = opt;
      break;
    }
    if (!primary) {
      for (const opt of ranked) {
        if (opt.itemIds.length === 0) continue;
        primary = opt;
        break;
      }
    }
  }
  if (primary) {
    push(primary, true, forceSpine);
    markUsed(primary.itemIds, usedPrimary);
  }

  const alts = [...candidates].sort(byGamesDesc);
  for (const opt of alts) {
    if (out.length >= limit) break;
    if (opt.itemIds.length === 0) continue;
    push(opt, false);
  }
  return out;
}

function optionsFromStats(
  stats: UrbanRankedStat[],
  limit: number,
  usedPrimary: Set<number>,
  toItems: (stat: UrbanRankedStat) => number[] | null,
): BuildStepOption[] {
  const candidates: RawOption[] = [];
  const seen = new Set<string>();
  for (const stat of [...stats].sort(byGamesDesc)) {
    const itemIds = toItems(stat);
    if (!itemIds || itemIds.length === 0) continue;
    const key = itemIds.join("-");
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      key: stat.key,
      itemIds,
      games: stat.games,
      winRate: stat.winRate,
    });
  }
  return pickStepOptions(candidates, limit, usedPrimary);
}

/**
 * Per-slot candidates from core_path keys.
 * First entry is always the top path's item for this slot, with that path's
 * games/WR (same across 1st/2nd/3rd). Alts keep per-item slot aggregates.
 */
function coreSlotCandidates(
  cores: UrbanRankedStat[],
  slotIndex: number,
  primaryPathIds: number[],
  pathGames: number,
  pathWinRate: number,
): RawOption[] {
  type Agg = { itemId: number; games: number; wins: number };
  const byItem = new Map<number, Agg>();
  for (const stat of cores) {
    const ids = parseItemIds(stat.key);
    const itemId = ids[slotIndex];
    if (!itemId) continue;
    const prev = byItem.get(itemId);
    if (prev) {
      prev.games += stat.games;
      prev.wins += stat.wins;
    } else {
      byItem.set(itemId, {
        itemId,
        games: stat.games,
        wins: stat.wins,
      });
    }
  }

  const primaryId = primaryPathIds[slotIndex];
  const ranked = [...byItem.values()].sort((a, b) => b.games - a.games);
  const out: RawOption[] = [];

  if (primaryId) {
    out.push({
      key: String(primaryId),
      itemIds: [primaryId],
      games: pathGames,
      winRate: pathWinRate,
    });
  }

  for (const agg of ranked) {
    if (agg.itemId === primaryId) continue;
    out.push({
      key: String(agg.itemId),
      itemIds: [agg.itemId],
      games: agg.games,
      winRate: agg.games > 0 ? agg.wins / agg.games : 0,
    });
  }
  return out;
}

function situationalSlotCandidates(
  situational: UrbanRankedStat[],
  slot: number,
): RawOption[] {
  const forSlot = situational.filter((s) => parseSituational(s)?.slot === slot);
  const out: RawOption[] = [];
  const seen = new Set<number>();
  for (const stat of [...forSlot].sort(byGamesDesc)) {
    const parsed = parseSituational(stat);
    if (!parsed || seen.has(parsed.itemId)) continue;
    seen.add(parsed.itemId);
    out.push({
      key: stat.key,
      itemIds: [parsed.itemId],
      games: stat.games,
      winRate: stat.winRate,
    });
  }
  return out;
}

/**
 * One build timeline: starter → flex → boots → core1 → core2 → core3 → sit4 → sit5 → sit6.
 * Core primaries are locked to the top `core_path` spine and share that path's
 * games/WR. Starter/boots/situational stay satellite picks; primary items stay unique.
 */
export function assembleBuildSteps(
  recs: UrbanChampionRecommendations,
  optionsPerStep = 3,
): BuildStep[] {
  const starters = recs.starters ?? [];
  const boots = recs.boots ?? [];
  const cores = [...(recs.corePaths ?? [])].sort(byGamesDesc);
  const situational = recs.situational ?? [];
  const usedPrimary = new Set<number>();
  const steps: BuildStep[] = [];

  const { main: mainStarters, flex: flexStarters } =
    starterMainAndFlexCandidates(starters);

  const starterOpts = pickStepOptions(
    mainStarters,
    optionsPerStep,
    usedPrimary,
  );
  if (starterOpts.length > 0) {
    steps.push({
      id: "starter",
      label: "Starter",
      options: starterOpts,
      starterPotionCount: starterPotionDisplayCount(starters),
    });
  }

  const flexOpts = pickStepOptions(flexStarters, optionsPerStep, usedPrimary);
  if (flexOpts.length > 0) {
    steps.push({ id: "flex", label: "Flex", options: flexOpts });
  }

  const bootsOpts = optionsFromStats(
    boots,
    optionsPerStep,
    usedPrimary,
    (s) => {
      const ids = parseItemIds(s.key);
      return ids.length > 0 ? [ids[0]!] : null;
    },
  );
  if (bootsOpts.length > 0) {
    steps.push({ id: "boots", label: "Boots", options: bootsOpts });
  }

  const primaryPath = cores[0] ?? null;
  const primaryPathIds = primaryPath ? parseItemIds(primaryPath.key) : [];
  const pathGames = Number(primaryPath?.games) || 0;
  const pathWinRate = Number(primaryPath?.winRate) || 0;
  const coreLabels = ["1st", "2nd", "3rd"] as const;
  for (let i = 0; i < 3; i++) {
    const spineId = primaryPathIds[i];
    const candidates = coreSlotCandidates(
      cores,
      i,
      primaryPathIds,
      pathGames,
      pathWinRate,
    );
    // Always lock primary to the spine item when present (coherence > dedupe).
    const opts = pickStepOptions(candidates, optionsPerStep, usedPrimary, {
      preferFirst: true,
      forceSpine: Boolean(spineId && candidates[0]?.itemIds[0] === spineId),
    });
    if (opts.length === 0) continue;
    steps.push({
      id: `core-${i + 1}`,
      label: coreLabels[i]!,
      options: opts,
    });
  }

  for (const slot of [4, 5, 6] as const) {
    const opts = pickStepOptions(
      situationalSlotCandidates(situational, slot),
      optionsPerStep,
      usedPrimary,
    );
    if (opts.length === 0) continue;
    steps.push({
      id: `sit-${slot}`,
      label: `${slot}th`,
      options: opts,
    });
  }

  return steps;
}

function parseSkillSlots(key: string): string[] {
  return key
    .split("-")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s === "Q" || s === "W" || s === "E" || s === "R");
}

function priorityLetters(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[>|\-]/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s === "Q" || s === "W" || s === "E" || s === "R");
}

/** Derive Q>W>E max-rank order from a full skill_order when priority is missing. */
function priorityFromOrder(slots: string[]): string[] {
  const counts: Record<string, number> = { Q: 0, W: 0, E: 0 };
  const order: string[] = [];
  for (const slot of slots) {
    if (slot !== "Q" && slot !== "W" && slot !== "E") continue;
    counts[slot] = (counts[slot] ?? 0) + 1;
    if (counts[slot] === 5 && !order.includes(slot)) order.push(slot);
  }
  for (const slot of ["Q", "W", "E"]) {
    if (!order.includes(slot)) order.push(slot);
  }
  return order.slice(0, 3);
}

type SkillLetter = "Q" | "W" | "E" | "R";
type BasicLetter = "Q" | "W" | "E";

const BASIC_CAPS: Record<SkillLetter, number> = { Q: 5, W: 5, E: 5, R: 3 };
const R_LEVELS = new Set([6, 11, 16]);

function asSkillLetter(raw: string): SkillLetter | null {
  const s = raw.trim().toUpperCase();
  if (s === "Q" || s === "W" || s === "E" || s === "R") return s;
  return null;
}

function asBasicLetter(raw: string): BasicLetter | null {
  const s = asSkillLetter(raw);
  return s && s !== "R" ? s : null;
}

/**
 * Pad a recommended skill_order out to 18 levels (top laners go past the
 * usual 15-step scrape): R at 6/11/16, otherwise follow Q/W/E priority caps.
 */
function extendSkillOrderTo18(
  slots: string[],
  priority: string[],
): string[] {
  const out: SkillLetter[] = [];
  for (const raw of slots) {
    const s = asSkillLetter(raw);
    if (s) out.push(s);
  }
  const counts: Record<SkillLetter, number> = { Q: 0, W: 0, E: 0, R: 0 };
  for (const s of out) counts[s] += 1;

  const prio: BasicLetter[] = [];
  for (const raw of priority) {
    const s = asBasicLetter(raw);
    if (s && !prio.includes(s)) prio.push(s);
  }
  for (const s of ["Q", "W", "E"] as const) {
    if (!prio.includes(s)) prio.push(s);
  }

  while (out.length < 18) {
    const level = out.length + 1;
    let pick: SkillLetter | null = null;
    if (R_LEVELS.has(level) && counts.R < BASIC_CAPS.R) {
      pick = "R";
    } else {
      for (const ab of prio) {
        if (counts[ab] < BASIC_CAPS[ab]) {
          pick = ab;
          break;
        }
      }
      if (!pick && counts.R < BASIC_CAPS.R) pick = "R";
    }
    if (!pick) break;
    out.push(pick);
    counts[pick] += 1;
  }
  return out;
}

/** Single recommended skill path: priority letters + full level-up sequence. */
export function assembleSkillPath(
  recs: UrbanChampionRecommendations,
): AssembledSkillPath | null {
  const orders = [...(recs.skillOrders ?? [])].sort(byGamesDesc);
  const topOrder = orders[0];
  const topPriority = [...(recs.skillPriorities ?? [])].sort(byGamesDesc)[0];

  if (!topOrder && !topPriority) return null;

  let slots = topOrder ? parseSkillSlots(topOrder.key) : [];
  let priority = priorityLetters(topPriority?.key);
  if (priority.length === 0 && slots.length > 0) {
    priority = priorityFromOrder(slots);
  }
  if (slots.length === 0 && priority.length > 0) {
    slots = extendSkillOrderTo18([], priority);
  } else if (slots.length > 0 && slots.length < 18) {
    slots = extendSkillOrderTo18(slots, priority);
  }

  return {
    key: topOrder?.key ?? topPriority?.key ?? "skill",
    slots,
    priority: priority.length > 0 ? priority.join(">") : null,
    games: topOrder?.games ?? topPriority?.games ?? 0,
    winRate: topOrder?.winRate ?? topPriority?.winRate ?? 0,
  };
}
