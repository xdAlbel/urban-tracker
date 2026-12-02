/**
 * Stack Pace & Goal Tracker — client-side curve + live extraction for
 * League infinite-stacking champions. No backend queries.
 */
import {
  championNameFromId,
  getChampionBaseStats,
  scaledBaseStat,
  sumItemFlatStats,
  type ChampionBaseStats,
} from "./ddragon";
import type { LiveData, LivePlayer } from "./overlayHud";

export type StackCurveKey =
  | "Veigar"
  | "Senna"
  | "Thresh"
  | "Sion"
  | "Swain"
  | "Chogath"
  | "Kindred"
  | "Belveth"
  | "Smolder"
  | "AurelionSol"
  | "Nasus"
  | "Bard";

export type StackMode = "live" | "curve";

export type StackCurveDef = {
  key: StackCurveKey;
  mode: StackMode;
  /** Default spawn offset (seconds); jungle may override. */
  spawnSec: number;
  jungleSpawnSec?: number;
  baseRate: number;
  exponent: number;
  unit: string;
  milestones: number[];
  /** Optional role multiplier when position matches. */
  roleBoost?: { positions: string[]; multiplier: number };
};

export const STACK_CURVES: Record<StackCurveKey, StackCurveDef> = {
  Veigar: {
    key: "Veigar",
    mode: "live",
    spawnSec: 30,
    baseRate: 6.4,
    exponent: 1.18,
    unit: "AP",
    milestones: [100, 150, 220, 300],
  },
  Senna: {
    key: "Senna",
    mode: "live",
    spawnSec: 30,
    baseRate: 3.6,
    exponent: 1.12,
    unit: "souls",
    milestones: [40, 80, 100, 140],
    roleBoost: { positions: ["BOTTOM", "ADC"], multiplier: 1.3 },
  },
  Thresh: {
    key: "Thresh",
    mode: "live",
    spawnSec: 30,
    baseRate: 3.9,
    exponent: 1.1,
    unit: "souls",
    milestones: [45, 75, 100, 130],
  },
  Sion: {
    key: "Sion",
    mode: "live",
    spawnSec: 30,
    baseRate: 30,
    exponent: 1.12,
    unit: "HP",
    milestones: [400, 600, 850, 1100],
  },
  Swain: {
    key: "Swain",
    mode: "live",
    spawnSec: 30,
    baseRate: 2.05,
    exponent: 1.14,
    unit: "fragments",
    milestones: [25, 45, 60, 80],
    roleBoost: { positions: ["MIDDLE", "MID"], multiplier: 1.15 },
  },
  Chogath: {
    key: "Chogath",
    mode: "live",
    spawnSec: 30,
    jungleSpawnSec: 55,
    baseRate: 0.56,
    exponent: 1.0,
    unit: "feasts",
    milestones: [6, 8, 10, 14],
  },
  Kindred: {
    key: "Kindred",
    mode: "live",
    spawnSec: 55,
    baseRate: 0.42,
    exponent: 1.03,
    unit: "marks",
    milestones: [4, 7, 10, 13],
  },
  Belveth: {
    key: "Belveth",
    mode: "live",
    spawnSec: 55,
    baseRate: 3.2,
    exponent: 1.15,
    unit: "lavender",
    milestones: [40, 70, 95, 125],
  },
  Smolder: {
    key: "Smolder",
    mode: "curve",
    spawnSec: 30,
    baseRate: 6.95,
    exponent: 1.15,
    unit: "stacks",
    milestones: [25, 125, 225],
  },
  AurelionSol: {
    key: "AurelionSol",
    mode: "curve",
    spawnSec: 30,
    baseRate: 6.6,
    exponent: 1.22,
    unit: "stardust",
    milestones: [100, 175, 250, 325],
  },
  Nasus: {
    key: "Nasus",
    mode: "curve",
    spawnSec: 30,
    baseRate: 16.5,
    exponent: 1.16,
    unit: "stacks",
    milestones: [225, 375, 500, 675],
  },
  Bard: {
    key: "Bard",
    mode: "curve",
    spawnSec: 30,
    baseRate: 2.4,
    exponent: 1.08,
    unit: "chimes",
    milestones: [25, 45, 60, 80],
  },
};

const KEY_BY_DDRAGON: Record<string, StackCurveKey> = {
  veigar: "Veigar",
  senna: "Senna",
  thresh: "Thresh",
  sion: "Sion",
  swain: "Swain",
  chogath: "Chogath",
  kindred: "Kindred",
  belveth: "Belveth",
  smolder: "Smolder",
  aurelionsol: "AurelionSol",
  nasus: "Nasus",
  bard: "Bard",
};

export function stackCurveKeyForChampion(
  championId: number,
  championName?: string | null,
): StackCurveKey | null {
  const ddragon = championNameFromId(championId)?.toLowerCase();
  if (ddragon && KEY_BY_DDRAGON[ddragon]) return KEY_BY_DDRAGON[ddragon];
  const compact = (championName ?? "")
    .trim()
    .toLowerCase()
    .replace(/['\s.]/g, "");
  if (compact && KEY_BY_DDRAGON[compact]) return KEY_BY_DDRAGON[compact];
  return null;
}

export function isStackingChampion(
  championId: number,
  championName?: string | null,
): boolean {
  return stackCurveKeyForChampion(championId, championName) != null;
}

export type OverlayStacksPayload = {
  active: boolean;
  key: StackCurveKey | null;
  mode: StackMode | null;
  unit: string;
  /** Live stacks when mode=live; null for curve-only. */
  currentStacks: number | null;
  goalNow: number;
  targetGoal: number;
  paceDelta: number | null;
  stacksPerMin: number | null;
  /** Formatted MM:SS or --:-- */
  etaLabel: string;
  /** Curve-only: Goal @ MM:SS */
  goalAtLabel: string | null;
  activeMin: number;
  gameTimeSec: number;
};

export function emptyStacksPayload(): OverlayStacksPayload {
  return {
    active: false,
    key: null,
    mode: null,
    unit: "",
    currentStacks: null,
    goalNow: 0,
    targetGoal: 0,
    paceDelta: null,
    stacksPerMin: null,
    etaLabel: "--:--",
    goalAtLabel: null,
    activeMin: 0,
    gameTimeSec: 0,
  };
}

const RABADON = 3089;

type LiveChampionStats = {
  abilityPower?: number;
  attackDamage?: number;
  attackRange?: number;
  attackSpeed?: number;
  maxHealth?: number;
};

type LiveAbility = { abilityLevel?: number };
type LiveStatRune = { id?: number; rawDescription?: string };

function roleMultiplier(def: StackCurveDef, position: string): number {
  const boost = def.roleBoost;
  if (!boost) return 1;
  const pos = position.trim().toUpperCase();
  if (boost.positions.some((p) => p.toUpperCase() === pos)) {
    return boost.multiplier;
  }
  return 1;
}

function spawnSeconds(def: StackCurveDef, position: string): number {
  const pos = position.trim().toUpperCase();
  if (pos === "JUNGLE" && def.jungleSpawnSec != null) return def.jungleSpawnSec;
  return def.spawnSec;
}

export function activeMinutes(gameTimeSec: number, spawnSec: number): number {
  if (gameTimeSec < spawnSec) return 0;
  return Math.max(0.25, (gameTimeSec - spawnSec) / 60);
}

export function stackGoalAt(
  def: StackCurveDef,
  gameTimeSec: number,
  position: string,
): number {
  const spawn = spawnSeconds(def, position);
  if (gameTimeSec < spawn) return 0;
  const activeMin = activeMinutes(gameTimeSec, spawn);
  const mult = roleMultiplier(def, position);
  return Math.round(
    def.baseRate * Math.pow(activeMin, def.exponent) * mult,
  );
}

function nextMilestone(current: number, milestones: number[], goalNow: number): number {
  for (const m of milestones) {
    if (m > current) return m;
  }
  return milestones[milestones.length - 1] ?? Math.max(goalNow, 1);
}

function formatEta(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec < 0) return "--:--";
  if (totalSec > 90 * 60) return "--:--";
  const s = Math.round(totalSec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function curveEtaSec(
  def: StackCurveDef,
  spawnSec: number,
  targetGoal: number,
  effectiveRate: number,
  paceRatio = 1,
): number {
  const rate = Math.max(1e-6, effectiveRate * Math.max(0.25, paceRatio));
  const activeMin = Math.pow(targetGoal / rate, 1 / def.exponent);
  return spawnSec + 60 * activeMin;
}

/** Flat shard contributions (approx Season 2024+ values). */
function runeFlatStats(
  statRunes: LiveStatRune[] | undefined,
  level: number,
  preferAp: boolean,
): { hp: number; ad: number; ap: number; as: number } {
  const out = { hp: 0, ad: 0, ap: 0, as: 0 };
  const lvl = Math.max(1, Math.min(18, level || 1));
  for (const r of statRunes ?? []) {
    const id = Number(r.id);
    if (!Number.isFinite(id)) continue;
    // Adaptive Force
    if (id === 5008 || id === 5010) {
      if (preferAp) out.ap += 15;
      else out.ad += 9;
      continue;
    }
    // Attack Speed
    if (id === 5005) {
      out.as += 0.1;
      continue;
    }
    // Health scaling (~10 → 180)
    if (id === 5001 || id === 5011) {
      out.hp += 10 + ((180 - 10) * (lvl - 1)) / 17;
      continue;
    }
  }
  return out;
}

function inventoryIds(player: LivePlayer | null): number[] {
  if (!player?.items?.length) return [];
  const out: number[] = [];
  for (const it of player.items) {
    const id = it.itemID ?? 0;
    if (id > 0) out.push(id);
  }
  return out;
}

function hasItem(ids: number[], itemId: number): boolean {
  return ids.includes(itemId);
}

function extractLiveStacks(
  key: StackCurveKey,
  level: number,
  stats: LiveChampionStats | undefined,
  itemIds: number[],
  statRunes: LiveStatRune[] | undefined,
  rLevel: number,
  base: ChampionBaseStats | null,
): number | null {
  if (!stats || !base) return null;
  const items = sumItemFlatStats(itemIds);
  const preferAp =
    key === "Veigar" || key === "Thresh" || key === "Swain" || key === "Chogath";
  const runes = runeFlatStats(statRunes, level, preferAp);
  const baseHP = scaledBaseStat(base.hp, base.hpperlevel, level);
  const baseAD = scaledBaseStat(
    base.attackdamage,
    base.attackdamageperlevel,
    level,
  );
  // AS per-level is percent of base in DDragon (e.g. 2.5 means +2.5% of base/level).
  const levelBonusAS =
    (base.attackspeedperlevel / 100) *
    (level - 1) *
    (0.7025 + 0.0175 * (level - 1));

  const ap = Number(stats.abilityPower) || 0;
  const ad = Number(stats.attackDamage) || 0;
  const hp = Number(stats.maxHealth) || 0;
  const range = Number(stats.attackRange) || 0;
  const as = Number(stats.attackSpeed) || 0;
  const deathcap = hasItem(itemIds, RABADON);

  switch (key) {
    case "Veigar":
    case "Thresh": {
      const raw = ap / (deathcap ? 1.35 : 1.0);
      return Math.max(0, Math.round(raw - items.flatAP - runes.ap));
    }
    case "Senna": {
      const bonus = ad - baseAD - items.flatAD - runes.ad;
      return Math.max(0, Math.round(bonus / 0.75));
    }
    case "Sion":
      return Math.max(0, Math.round(hp - baseHP - items.flatHP - runes.hp));
    case "Swain": {
      const bonusHp = hp - baseHP - items.flatHP - runes.hp;
      return Math.max(0, Math.round(bonusHp / 12));
    }
    case "Chogath": {
      const feastHp = rLevel === 3 ? 160 : rLevel === 2 ? 120 : 80;
      const bonusHp = hp - baseHP - items.flatHP - runes.hp;
      return Math.max(0, Math.round(bonusHp / feastHp));
    }
    case "Kindred": {
      if (range < 575) return 0;
      return 4 + Math.floor((range - 575) / 25) * 3;
    }
    case "Belveth": {
      const perStack =
        0.0025 + (0.0025 * (Math.max(1, level) - 1)) / 17;
      if (perStack <= 0 || base.attackspeed <= 0) return null;
      const bonusRatio = as / base.attackspeed - 1;
      const stacks =
        (bonusRatio - levelBonusAS - items.percentAS - runes.as) / perStack;
      return Math.max(0, Math.round(stacks));
    }
    default:
      return null;
  }
}

export type StackComputeInput = {
  championId: number;
  championName?: string | null;
  position: string;
  gameTimeSec: number;
  level: number;
  stats?: LiveChampionStats;
  itemIds: number[];
  statRunes?: LiveStatRune[];
  rLevel: number;
};

export function computeStackPace(
  input: StackComputeInput,
): OverlayStacksPayload {
  const key = stackCurveKeyForChampion(
    input.championId,
    input.championName,
  );
  if (!key) return emptyStacksPayload();
  const def = STACK_CURVES[key];
  const spawn = spawnSeconds(def, input.position);
  const activeMin = activeMinutes(input.gameTimeSec, spawn);
  const effectiveRate = def.baseRate * roleMultiplier(def, input.position);
  const goalNow = stackGoalAt(def, input.gameTimeSec, input.position);

  if (def.mode === "curve") {
    const targetGoal = nextMilestone(goalNow, def.milestones, goalNow);
    const etaSec = curveEtaSec(def, spawn, targetGoal, effectiveRate, 1);
    const goalAtSec = curveEtaSec(def, spawn, targetGoal, effectiveRate, 1);
    return {
      active: true,
      key,
      mode: "curve",
      unit: def.unit,
      currentStacks: null,
      goalNow,
      targetGoal,
      paceDelta: null,
      stacksPerMin: null,
      etaLabel: formatEta(etaSec),
      goalAtLabel: `Goal @ ${formatEta(goalAtSec)}`,
      activeMin,
      gameTimeSec: input.gameTimeSec,
    };
  }

  const base = getChampionBaseStats(input.championId);
  const currentStacks = extractLiveStacks(
    key,
    input.level,
    input.stats,
    input.itemIds,
    input.statRunes,
    input.rLevel,
    base,
  );
  const stacks = currentStacks ?? 0;
  const targetGoal = nextMilestone(stacks, def.milestones, goalNow);
  const stacksPerMin =
    activeMin > 0 ? +(stacks / activeMin).toFixed(1) : 0;
  const paceDelta = Math.round(stacks - goalNow);
  const paceRatio =
    goalNow > 0 ? Math.max(0.25, stacks / Math.max(1, goalNow)) : 1;
  const etaSec = curveEtaSec(
    def,
    spawn,
    targetGoal,
    effectiveRate,
    paceRatio,
  );

  return {
    active: true,
    key,
    mode: "live",
    unit: def.unit,
    currentStacks: currentStacks == null ? null : stacks,
    goalNow,
    targetGoal,
    paceDelta: currentStacks == null ? null : paceDelta,
    stacksPerMin: currentStacks == null ? null : stacksPerMin,
    etaLabel: formatEta(etaSec),
    goalAtLabel: null,
    activeMin,
    gameTimeSec: input.gameTimeSec,
  };
}

/** Build stack payload from a live snapshot (no-op for non-stack champs). */
export function stacksFromLiveData(
  data: LiveData,
  me: LivePlayer | null,
  championId: number,
): OverlayStacksPayload {
  if (!me || !championId) return emptyStacksPayload();
  if (!isStackingChampion(championId, me.championName ?? me.rawChampionName)) {
    return emptyStacksPayload();
  }
  const active = data.activePlayer;
  const stats = active?.championStats;
  const rLevel = Number(active?.abilities?.R?.abilityLevel) || 1;
  const position = me.position || me.rawPosition || "";
  return computeStackPace({
    championId,
    championName: me.championName ?? me.rawChampionName,
    position,
    gameTimeSec: Number(data.gameData?.gameTime) || 0,
    level: Number(active?.level) || 1,
    stats,
    itemIds: inventoryIds(me),
    statRunes: active?.fullRunes?.statRunes,
    rLevel,
  });
}

/** Compact fingerprint for memoized overlay publishes. */
export function stacksFingerprint(s: OverlayStacksPayload): string {
  if (!s.active) return "off";
  return [
    s.key,
    s.mode,
    s.currentStacks ?? "-",
    s.goalNow,
    s.targetGoal,
    s.paceDelta ?? "-",
    s.stacksPerMin ?? "-",
    s.etaLabel,
    s.goalAtLabel ?? "-",
    Math.floor(s.gameTimeSec),
  ].join("|");
}
