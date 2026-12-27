import {
  itemConflictsWith,
  itemIsBoots,
  itemIsSupportBase,
  itemIsSupportUpgrade,
  itemIsUpgradeOf,
  itemSatisfiesAccept,
} from "./ddragon";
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

    // Doran's + potion, etc. - keep as stored.
    bumpBucket(starterBuckets, ids, games, wins);
  }

  if (pairSealRefill && (sealGames > 0 || refillGames > 0)) {
    // Avoid double-counting separate Seal / Refillable keys - use the larger sample.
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

function conflictsWithUsed(itemIds: number[], used: Set<number>): boolean {
  const owned = [...used];
  return itemIds.some((id) => itemConflictsWith(owned, id));
}

function markUsed(itemIds: number[], used: Set<number>): void {
  for (const id of itemIds) used.add(id);
}

/**
 * Build step options: primary pick must not reuse items already chosen as
 * primary in earlier steps (exact or exclusive-group). Alts skip anything that
 * conflicts with chosen primaries **or** the rest of the planned spine.
 * Never force a conflicting spine primary through — pick the next legal option.
 */
function pickStepOptions(
  candidates: RawOption[],
  limit: number,
  usedPrimary: Set<number>,
  opts?: {
    preferFirst?: boolean;
    forceSpine?: boolean;
    /** Other spine primaries (later slots) — alts must not conflict with these. */
    spineReserved?: number[];
  },
): BuildStepOption[] {
  const preferFirst = opts?.preferFirst ?? false;
  const forceSpine = opts?.forceSpine ?? false;
  const spineReserved = opts?.spineReserved ?? [];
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
  for (const opt of ranked) {
    if (opt.itemIds.length === 0) continue;
    if (conflictsWithUsed(opt.itemIds, usedPrimary)) continue;
    primary = opt;
    break;
  }
  if (primary) {
    push(primary, true, forceSpine && !conflictsWithUsed(primary.itemIds, usedPrimary));
    markUsed(primary.itemIds, usedPrimary);
  }

  const altBlocked = new Set<number>([...usedPrimary, ...spineReserved]);
  const alts = [...candidates].sort(byGamesDesc);
  for (const opt of alts) {
    if (out.length >= limit) break;
    if (opt.itemIds.length === 0) continue;
    if (conflictsWithUsed(opt.itemIds, altBlocked)) continue;
    push(opt, false);
  }
  return out;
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

export type AssembleBuildOptions = {
  optionsPerStep?: number;
  /** Force core primaries to this `core_path` key when present. */
  spinePathKey?: string | null;
  /** Prefer this boots item id as the primary boots option when present. */
  preferBootsId?: number | null;
  /** Prefer this support quest upgrade id as the primary support option when present. */
  preferSupportUpgradeId?: number | null;
  /**
   * Lock core-1..core-3 primaries to these ids (purchase order).
   * `null` keeps the spine / top-WR pick for that slot.
   */
  lockedCoreIds?: Array<number | null | undefined>;
  /** Lock situational slot primaries (4/5/6) to purchased legendaries. */
  lockedSitIds?: Partial<Record<4 | 5 | 6, number>>;
};

/**
 * Inventory: boots + 5 legendaries = 6 slots.
 * Only ADC (BOTTOM) gets a 6th legendary recommendation (sell-boots endgame).
 */
export function sitSlotsForRole(
  role: string | null | undefined,
): Array<4 | 5 | 6> {
  const r = (role || "").toUpperCase();
  if (r === "BOTTOM" || r === "ADC") return [4, 5, 6];
  return [4, 5];
}

function withForcedPrimary(
  candidates: RawOption[],
  forcedId: number | null | undefined,
): RawOption[] {
  if (!forcedId || forcedId <= 0) return candidates;
  const existing = candidates.find((c) => c.itemIds[0] === forcedId);
  const rest = candidates.filter((c) => c.itemIds[0] !== forcedId);
  const head =
    existing ??
    ({
      key: String(forcedId),
      itemIds: [forcedId],
      games: 0,
      winRate: 0,
    } satisfies RawOption);
  return [head, ...rest];
}

/**
 * One build timeline: starter → flex → boots → (support upgrade) → core1 → core2
 * → core3 → sit4 → sit5 (→ sit6 for ADC only). Core / sit / boots / support / starter
 * primaries follow `recs.primaryBuild` when present. Alts may come from other lists
 * if they don't conflict.
 */
export function assembleBuildSteps(
  recs: UrbanChampionRecommendations,
  optionsPerStepOrOpts: number | AssembleBuildOptions = 3,
): BuildStep[] {
  const opts: AssembleBuildOptions =
    typeof optionsPerStepOrOpts === "number"
      ? { optionsPerStep: optionsPerStepOrOpts }
      : optionsPerStepOrOpts;
  const optionsPerStep = opts.optionsPerStep ?? 3;
  const primaryBuild = recs.primaryBuild ?? null;
  const starters = recs.starters ?? [];
  const supportUpgrades = recs.supportUpgrades ?? [];
  const boots = recs.boots ?? [];
  const cores = [...(recs.corePaths ?? [])].sort(byGamesDesc);
  const situational = recs.situational ?? [];
  const sitSlots = sitSlotsForRole(recs.role);
  const usedPrimary = new Set<number>();
  const steps: BuildStep[] = [];

  const { main: mainStarters, flex: flexStarters } =
    starterMainAndFlexCandidates(starters);

  const preferStarterKey = primaryBuild?.starterKey ?? null;
  const preferBootsId = opts.preferBootsId ?? primaryBuild?.bootsId ?? null;
  const preferSupportUpgradeId =
    opts.preferSupportUpgradeId ?? primaryBuild?.supportUpgradeId ?? null;
  const spineKey =
    opts.spinePathKey != null && opts.spinePathKey !== ""
      ? opts.spinePathKey
      : primaryBuild?.corePathKey ?? null;
  const forced =
    spineKey != null && spineKey !== ""
      ? cores.find((c) => c.key === spineKey) ?? null
      : null;
  const primaryPath = forced ?? cores[0] ?? null;
  const lockedCores = opts.lockedCoreIds ?? [];
  const pathIdsRaw = primaryPath
    ? parseItemIds(primaryPath.key)
    : primaryBuild?.coreItemIds ?? [];
  const pathGames = Number(primaryPath?.games) || 0;
  const pathWinRate = Number(primaryPath?.winRate) || 0;

  // Full planned spine — alts must not conflict with any of these primaries.
  const spineReserved: number[] = [];
  const pushReserved = (id: number | null | undefined) => {
    if (id && id > 0 && !spineReserved.includes(id)) spineReserved.push(id);
  };
  if (preferBootsId) pushReserved(preferBootsId);
  if (preferSupportUpgradeId) pushReserved(preferSupportUpgradeId);
  for (let i = 0; i < 3; i++) {
    pushReserved(lockedCores[i] ?? pathIdsRaw[i] ?? null);
  }
  for (const slot of sitSlots) {
    pushReserved(
      opts.lockedSitIds?.[slot] ?? primaryBuild?.sitItemIds?.[slot - 4] ?? null,
    );
  }
  const pickOpts = (
    extra?: { preferFirst?: boolean; forceSpine?: boolean },
  ) => ({
    ...extra,
    spineReserved,
  });

  const starterCandidates = preferStarterKey
    ? (() => {
        const prefer = preferStarterKey;
        return [...mainStarters].sort((a, b) => {
          const aHit = a.key === prefer ? 1 : 0;
          const bHit = b.key === prefer ? 1 : 0;
          return bHit - aHit || b.games - a.games;
        });
      })()
    : mainStarters;

  const starterOpts = pickStepOptions(
    starterCandidates,
    optionsPerStep,
    usedPrimary,
    preferStarterKey
      ? pickOpts({ preferFirst: true, forceSpine: true })
      : pickOpts(),
  );
  if (starterOpts.length > 0) {
    steps.push({
      id: "starter",
      label: "Starter",
      options: starterOpts,
      starterPotionCount: starterPotionDisplayCount(starters),
    });
  }

  const flexOpts = pickStepOptions(
    flexStarters,
    optionsPerStep,
    usedPrimary,
    pickOpts(),
  );
  if (flexOpts.length > 0) {
    steps.push({ id: "flex", label: "Flex", options: flexOpts });
  }

  const bootsCandidates = bootsRawOptions(boots);
  if (preferBootsId) {
    const prefer = preferBootsId;
    bootsCandidates.sort((a, b) => {
      const aHit = a.itemIds[0] === prefer ? 1 : 0;
      const bHit = b.itemIds[0] === prefer ? 1 : 0;
      return bHit - aHit || b.games - a.games;
    });
  }
  const bootsOpts = pickStepOptions(
    bootsCandidates,
    optionsPerStep,
    usedPrimary,
    preferBootsId
      ? pickOpts({ preferFirst: true, forceSpine: true })
      : pickOpts(),
  );
  const primaryBootId = bootsOpts[0]?.itemIds[0] ?? 0;
  const primaryBootStat =
    boots.find((b) => Number(b.key) === primaryBootId) ?? boots[0];
  const bootMs = primaryBootStat?.avgCompletionMs;
  const bootsLabel =
    bootMs && Number.isFinite(bootMs) && bootMs > 0
      ? (() => {
          const sec = Math.round(bootMs / 1000);
          return `Boots | ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
        })()
      : "Boots";
  const bootsStep: BuildStep | null =
    bootsOpts.length > 0
      ? { id: "boots", label: bootsLabel, options: bootsOpts }
      : null;

  // Empirical boots position: 0 = before 1st, 1 = after 1st, 2 = after 2nd, 3 = after 3rd.
  const inferredBootSlot = (() => {
    if (typeof primaryBuild?.bootsAfterCoreIndex === "number") {
      return Math.max(0, Math.min(3, primaryBuild.bootsAfterCoreIndex));
    }
    const firstMs = recs.firstItems?.[0]?.avgCompletionMs;
    if (bootMs && firstMs) {
      return bootMs < firstMs ? 0 : 1;
    }
    return 0;
  })();

  if (bootsStep && inferredBootSlot === 0) {
    steps.push(bootsStep);
  }

  let supportCandidates = bootsRawOptions(supportUpgrades);
  if (
    preferSupportUpgradeId &&
    (supportCandidates.length > 0 || primaryBuild?.supportUpgradeId != null)
  ) {
    supportCandidates = withForcedPrimary(
      supportCandidates,
      preferSupportUpgradeId,
    );
  }
  const supportOpts = pickStepOptions(
    supportCandidates,
    optionsPerStep,
    usedPrimary,
    preferSupportUpgradeId
      ? pickOpts({ preferFirst: true, forceSpine: true })
      : pickOpts(),
  );
  if (supportOpts.length > 0) {
    steps.push({ id: "support", label: "Support", options: supportOpts });
  }

  const coreLabels = ["1st", "2nd", "3rd"] as const;
  let bootsInserted = inferredBootSlot === 0;
  for (let i = 0; i < 3; i++) {
    const lockedId = lockedCores[i] ?? null;
    const spineId = lockedId || pathIdsRaw[i] || null;
    let candidates = coreSlotCandidates(
      cores,
      i,
      pathIdsRaw,
      pathGames,
      pathWinRate,
    );
    candidates = withForcedPrimary(candidates, lockedId ?? spineId);
    const stepOpts = pickStepOptions(
      candidates,
      optionsPerStep,
      usedPrimary,
      pickOpts({
        preferFirst: true,
        forceSpine: Boolean(lockedId || spineId),
      }),
    );
    if (stepOpts.length > 0) {
      steps.push({
        id: `core-${i + 1}`,
        label: coreLabels[i]!,
        options: stepOpts,
      });
    }
    if (bootsStep && !bootsInserted && inferredBootSlot === i + 1) {
      steps.push(bootsStep);
      bootsInserted = true;
    }
  }
  if (bootsStep && !bootsInserted) {
    steps.push(bootsStep);
  }

  for (const slot of sitSlots) {
    const lockedId = opts.lockedSitIds?.[slot] ?? null;
    const preferSitId =
      lockedId ??
      primaryBuild?.sitItemIds?.[slot - 4] ??
      null;
    let candidates = situationalSlotCandidates(situational, slot);
    candidates = withForcedPrimary(candidates, preferSitId);
    const sitOpts = pickStepOptions(
      candidates,
      optionsPerStep,
      usedPrimary,
      preferSitId
        ? pickOpts({ preferFirst: true, forceSpine: true })
        : pickOpts(),
    );
    if (sitOpts.length === 0) continue;
    steps.push({
      id: `sit-${slot}`,
      label: `${slot}th`,
      options: sitOpts,
    });
  }

  return dedupeRecommendedPrimaries(steps);
}

function bootsRawOptions(boots: UrbanRankedStat[]): RawOption[] {
  const candidates: RawOption[] = [];
  const seen = new Set<string>();
  for (const stat of [...boots].sort(byGamesDesc)) {
    const ids = parseItemIds(stat.key);
    if (ids.length === 0) continue;
    const itemIds = [ids[0]!];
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
  return candidates;
}

function scoreIdsAgainstOwned(pathIds: number[], owned: number[]): number {
  if (pathIds.length === 0 || owned.length === 0) return 0;
  const bag = [...owned];
  let score = 0;
  for (const id of pathIds) {
    const at = bag.findIndex((o) => itemSatisfiesAccept(o, id));
    if (at < 0) continue;
    score += 1;
    bag.splice(at, 1);
  }
  return score;
}

/** Every item id that appears in the recommendation response (for off-path checks). */
function allRecommendedItemIds(
  recs: UrbanChampionRecommendations,
): number[] {
  const ids: number[] = [];
  const push = (id: number) => {
    if (id > 0 && !ids.includes(id)) ids.push(id);
  };
  for (const s of recs.starters ?? []) {
    for (const id of parseItemIds(s.key)) push(id);
  }
  for (const s of recs.supportUpgrades ?? []) {
    for (const id of parseItemIds(s.key)) push(id);
  }
  for (const s of recs.boots ?? []) {
    for (const id of parseItemIds(s.key)) push(id);
  }
  for (const s of recs.corePaths ?? []) {
    for (const id of parseItemIds(s.key)) push(id);
  }
  for (const s of recs.fullPaths ?? []) {
    for (const id of parseItemIds(s.key)) push(id);
  }
  for (const s of recs.situational ?? []) {
    const parsed = parseSituational(s);
    if (parsed) push(parsed.itemId);
  }
  const pb = recs.primaryBuild;
  if (pb) {
    for (const id of pb.coreItemIds) push(id);
    for (const id of pb.sitItemIds) {
      if (id != null) push(id);
    }
    if (pb.bootsId) push(pb.bootsId);
    if (pb.supportUpgradeId) push(pb.supportUpgradeId);
    if (pb.starterKey) {
      for (const id of parseItemIds(pb.starterKey)) push(id);
    }
  }
  return ids;
}

function ownedAbsorbedByRecs(ownedId: number, recIds: number[]): boolean {
  // Upgrade of a rec id, or a component that builds into a rec id.
  return recIds.some(
    (id) =>
      itemSatisfiesAccept(ownedId, id) || itemSatisfiesAccept(id, ownedId),
  );
}

export type ResolvedBuildPlan = {
  steps: BuildStep[];
  /** True when owned build items are not covered by any recommended path/row. */
  offPath: boolean;
  spinePathKey: string | null;
  preferBootsId: number | null;
  preferSupportUpgradeId: number | null;
};

/** True when live clock jumped back to early game (remake / new match). */
export function isMatchRewind(prev: number, next: number): boolean {
  return next < 45 && prev > 90;
}

/**
 * Track build-item purchase order from Live Client inventory snapshots.
 * Live Client has no purchase timestamps, so first-seen order (with upgrade
 * replacement) is treated as the player's build order.
 */
export class BuildPurchaseTracker {
  private order: number[] = [];
  private lastGameTime = 0;

  clear(): void {
    this.order = [];
    this.lastGameTime = 0;
  }

  noteGameTime(t: number): void {
    if (isMatchRewind(this.lastGameTime, t)) this.clear();
    this.lastGameTime = t;
  }

  /**
   * Sync from current build bag; returns lifetime purchase order.
   * Sold items stay in history so selling a starter for inventory space
   * does not rewind build progress.
   */
  noteInventory(bag: number[]): number[] {
    // Replace components with upgrades still in the bag.
    for (let i = 0; i < this.order.length; i++) {
      const cur = this.order[i]!;
      const upgrade = bag.find((b) => b !== cur && itemIsUpgradeOf(b, cur));
      if (upgrade) this.order[i] = upgrade;
    }

    // Append newly seen items in bag order (never drop sold ones mid-game).
    for (const id of bag) {
      if (
        this.order.some(
          (o) => itemSatisfiesAccept(id, o) || itemSatisfiesAccept(o, id),
        )
      ) {
        continue;
      }
      this.order.push(id);
    }

    return this.order.slice();
  }

  orderIds(): number[] {
    return this.order.slice();
  }
}

function starterItemIdSet(recs: UrbanChampionRecommendations): Set<number> {
  const ids = new Set<number>();
  for (const s of recs.starters ?? []) {
    for (const id of parseItemIds(s.key)) ids.add(id);
  }
  return ids;
}

function isStarterish(id: number, starterIds: Set<number>): boolean {
  for (const s of starterIds) {
    if (itemSatisfiesAccept(id, s) || itemSatisfiesAccept(s, id)) return true;
  }
  return false;
}

function isBootsish(id: number, bootsRecIds: number[]): boolean {
  if (itemIsBoots(id)) return true;
  return bootsRecIds.some(
    (b) => itemSatisfiesAccept(id, b) || itemSatisfiesAccept(b, id),
  );
}

/** Map owned id to a recommended id only when it matches the rec graph. */
function mapOwnedToRecId(owned: number, recIds: number[]): number | null {
  for (const id of recIds) {
    if (itemSatisfiesAccept(owned, id)) return id;
  }
  return null;
}

/**
 * Replan from purchase order for items that appear in recommendations.
 * Off-path buys (not in any rec row) keep the default recommended primaries
 * visible and only set `offPath`. Lockable buys follow purchase order; remaining
 * slots keep top win-rate / games picks. Primaries stay unique across steps.
 */
export function resolveBuildPlan(
  recs: UrbanChampionRecommendations,
  purchaseOrder: number[],
  optionsPerStep = 3,
): ResolvedBuildPlan {
  const cores = [...(recs.corePaths ?? [])].sort(byGamesDesc);
  const primaryBuild = recs.primaryBuild ?? null;
  const composedDefault =
    primaryBuild?.corePathKey
      ? cores.find((c) => c.key === primaryBuild.corePathKey) ?? null
      : null;
  const defaultPath = composedDefault ?? cores[0] ?? null;
  const defaultKey = defaultPath?.key ?? primaryBuild?.corePathKey ?? null;

  const bootsOpts = bootsRawOptions(recs.boots ?? []);
  const bootsRecIds = bootsOpts
    .map((o) => o.itemIds[0])
    .filter((id): id is number => Boolean(id && id > 0));
  const starterIds = starterItemIdSet(recs);
  const recIds = allRecommendedItemIds(recs);

  const boughtBoots = purchaseOrder.filter((id) =>
    isBootsish(id, bootsRecIds),
  );
  const boughtSupportUpgrades = purchaseOrder.filter((id) =>
    itemIsSupportUpgrade(id),
  );
  const boughtLegendaries = purchaseOrder.filter(
    (id) =>
      !isBootsish(id, bootsRecIds) &&
      !isStarterish(id, starterIds) &&
      !itemIsSupportBase(id) &&
      !itemIsSupportUpgrade(id),
  );

  // Only finished/upgrade matches of recommended items may rewrite primaries.
  // Components and fully off-path buys leave the default recommendations visible.
  const lockableBoots = boughtBoots
    .map((id) => mapOwnedToRecId(id, bootsRecIds))
    .filter((id): id is number => id != null);
  const lockableLegendaries = boughtLegendaries
    .map((id) => mapOwnedToRecId(id, recIds))
    .filter((id): id is number => id != null);
  const isSupportRole =
    (recs.role || "").toUpperCase() === "UTILITY" ||
    (recs.role || "").toUpperCase() === "SUPPORT" ||
    (recs.supportUpgrades?.length ?? 0) > 0;
  const offPath =
    purchaseOrder.length > 0 &&
    purchaseOrder.some(
      (id) =>
        !itemIsSupportBase(id) &&
        !(isSupportRole && itemIsSupportUpgrade(id)) &&
        !ownedAbsorbedByRecs(id, recIds),
    );

  const preferBootsId =
    lockableBoots[0] ?? primaryBuild?.bootsId ?? null;
  const preferSupportUpgradeId =
    boughtSupportUpgrades[0] ?? primaryBuild?.supportUpgradeId ?? null;

  const uniqueLocks: number[] = [];
  for (const id of lockableLegendaries) {
    if (uniqueLocks.includes(id)) continue;
    uniqueLocks.push(id);
  }

  // Prefer a published core_path that overlaps lockable buys; stay on the
  // composed primaryBuild spine when scores tie.
  let best = defaultPath;
  let bestScore = defaultPath
    ? scoreIdsAgainstOwned(parseItemIds(defaultPath.key), uniqueLocks)
    : 0;
  for (const path of cores) {
    const score = scoreIdsAgainstOwned(parseItemIds(path.key), uniqueLocks);
    if (score > bestScore) {
      best = path;
      bestScore = score;
    } else if (
      score === bestScore &&
      primaryBuild?.corePathKey &&
      path.key === primaryBuild.corePathKey
    ) {
      best = path;
    }
  }
  const spinePathKey = best?.key ?? defaultKey;
  const spineIds = best
    ? parseItemIds(best.key)
    : primaryBuild?.coreItemIds ?? [];

  // Place each bought item on the earliest timeline step that lists it
  // (spine or cross-path alt), so finishing the final item does not shove
  // an alternate into a new trailing recommended slot.
  const sitSlots = sitSlotsForRole(recs.role);
  const lockedCoreIds: Array<number | null> = [null, null, null];
  const lockedSitIds: Partial<Record<4 | 5 | 6, number>> = {};
  const slotTaken = new Set<string>();
  const placeLock = (slotKey: string, id: number) => {
    if (slotTaken.has(slotKey)) return false;
    slotTaken.add(slotKey);
    if (slotKey.startsWith("core-")) {
      lockedCoreIds[Number(slotKey.slice(5)) - 1] = id;
    } else if (slotKey.startsWith("sit-")) {
      lockedSitIds[Number(slotKey.slice(4)) as 4 | 5 | 6] = id;
    }
    return true;
  };

  for (const id of uniqueLocks) {
    let placed = false;
    // Spine first: lock the matching core step when the buy is on the path.
    for (let i = 0; i < 3; i++) {
      if (lockedCoreIds[i] != null) continue;
      if (!coreSlotAccepts(cores, i, spineIds, id)) continue;
      placed = placeLock(`core-${i + 1}`, id);
      if (placed) break;
    }
    if (placed) continue;
    for (const slot of sitSlots) {
      if (lockedSitIds[slot] != null) continue;
      if (
        !situationalSlotAccepts(
          recs.situational ?? [],
          slot,
          id,
          primaryBuild,
        )
      ) {
        continue;
      }
      placed = placeLock(`sit-${slot}`, id);
      if (placed) break;
    }
    if (placed) continue;
    // Fallback: prefer empty sit over empty core so an early sit buy does not
    // rewrite an unfinished spine primary.
    for (const slot of sitSlots) {
      if (placeLock(`sit-${slot}`, id)) {
        placed = true;
        break;
      }
    }
    if (placed) continue;
    for (let i = 0; i < 3; i++) {
      if (placeLock(`core-${i + 1}`, id)) break;
    }
  }

  const steps = assembleBuildSteps(recs, {
    optionsPerStep,
    spinePathKey,
    preferBootsId,
    preferSupportUpgradeId,
    lockedCoreIds,
    lockedSitIds,
  });

  return {
    steps: dedupeRecommendedPrimaries(steps),
    offPath,
    spinePathKey,
    preferBootsId,
    preferSupportUpgradeId,
  };
}

function coreSlotAccepts(
  cores: UrbanRankedStat[],
  slotIndex: number,
  spineIds: number[],
  itemId: number,
): boolean {
  if (spineIds[slotIndex] && itemSatisfiesAccept(itemId, spineIds[slotIndex]!)) {
    return true;
  }
  for (const stat of cores) {
    const id = parseItemIds(stat.key)[slotIndex];
    if (id && itemSatisfiesAccept(itemId, id)) return true;
  }
  return false;
}

function situationalSlotAccepts(
  situational: UrbanRankedStat[],
  slot: number,
  itemId: number,
  primaryBuild?: UrbanChampionRecommendations["primaryBuild"],
): boolean {
  const composed = primaryBuild?.sitItemIds?.[slot - 4] ?? null;
  if (composed && itemSatisfiesAccept(itemId, composed)) return true;
  for (const stat of situational) {
    const parsed = parseSituational(stat);
    if (!parsed || parsed.slot !== slot) continue;
    if (itemSatisfiesAccept(itemId, parsed.itemId)) return true;
  }
  return false;
}

/**
 * Ensure no item id (or exclusive-group peer) is recommended on more than one
 * step. Never promote an alternate into a new recommended primary — that caused
 * the overlay to "continue" into the last step's alt after the build was done.
 */
function dedupeRecommendedPrimaries(steps: BuildStep[]): BuildStep[] {
  const used = new Set<number>();
  return steps.map((step) => {
    const primary =
      step.options.find((o) => o.recommended) ?? step.options[0] ?? null;
    if (!primary) return step;
    const primaryId = primary.itemIds[0] ?? 0;
    if (primaryId > 0 && itemConflictsWith([...used], primaryId)) {
      return {
        ...step,
        options: step.options.map((o) =>
          o.itemIds[0] === primaryId
            ? { ...o, recommended: false, spine: undefined }
            : o,
        ),
      };
    }
    if (primaryId > 0) used.add(primaryId);
    return step;
  });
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
