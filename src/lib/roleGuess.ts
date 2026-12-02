import type { ChampionRolePriors, RoleName } from "./rolePriors";
import { getRolePriors } from "./rolePriors";

export const API_ROLES: RoleName[] = [
  "TOP",
  "JUNGLE",
  "MIDDLE",
  "BOTTOM",
  "UTILITY",
];

const EPSILON = 1e-6;

/** Scraper role → UI role used by ROLE_ICONS / normalizeRole display. */
export function apiRoleToUiRole(role: RoleName | string): string {
  switch (role) {
    case "MIDDLE":
      return "MID";
    case "BOTTOM":
      return "ADC";
    case "UTILITY":
      return "SUPPORT";
    default:
      return role;
  }
}

export type EnemyPick = {
  cellId: number;
  championId: number;
  /** Locked LCU assignedPosition mapped to API role, if present. */
  lockedApiRole?: RoleName | null;
};

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items.slice()];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const rest = items.slice(0, i).concat(items.slice(i + 1));
    for (const p of permutations(rest)) {
      out.push([items[i], ...p]);
    }
  }
  return out;
}

function priorScore(
  championId: number,
  role: RoleName,
  priors: Record<string, ChampionRolePriors> | undefined,
): number {
  const p = priors?.[String(championId)]?.[role];
  if (typeof p === "number" && p > 0) return p;
  return EPSILON;
}

/**
 * Assign distinct roles to enemy champions by maximizing the product of
 * role priors over all 1-to-1 injections into free roles (≤ 5! = 120).
 *
 * Returns map cellId → API role.
 */
export function assignEnemyRoles(picks: EnemyPick[]): Map<number, RoleName> {
  const result = new Map<number, RoleName>();
  const table = getRolePriors();
  const priors = table?.priors;

  const lockedRoles = new Set<RoleName>();
  const freePicks: EnemyPick[] = [];

  for (const pick of picks) {
    if (pick.championId <= 0) continue;
    if (pick.lockedApiRole && API_ROLES.includes(pick.lockedApiRole)) {
      result.set(pick.cellId, pick.lockedApiRole);
      lockedRoles.add(pick.lockedApiRole);
    } else {
      freePicks.push(pick);
    }
  }

  if (freePicks.length === 0) return result;

  const freeRoles = API_ROLES.filter((r) => !lockedRoles.has(r));
  if (freePicks.length > freeRoles.length) {
    // Shouldn't happen in 5v5; assign greedily as fallback.
    for (let i = 0; i < freePicks.length; i++) {
      result.set(freePicks[i].cellId, freeRoles[i % freeRoles.length]);
    }
    return result;
  }

  // Choose k roles out of freeRoles, then permute them onto freePicks.
  const roleCombos = combinations(freeRoles, freePicks.length);
  let bestScore = -1;
  let bestAssign: RoleName[] | null = null;

  for (const combo of roleCombos) {
    for (const perm of permutations(combo)) {
      let score = 1;
      for (let i = 0; i < freePicks.length; i++) {
        score *= priorScore(freePicks[i].championId, perm[i], priors);
      }
      if (score > bestScore) {
        bestScore = score;
        bestAssign = perm;
      }
    }
  }

  if (bestAssign) {
    for (let i = 0; i < freePicks.length; i++) {
      result.set(freePicks[i].cellId, bestAssign[i]);
    }
  }

  return result;
}

function combinations<T>(items: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  if (k === items.length) return [items.slice()];
  const out: T[][] = [];
  function rec(start: number, acc: T[]) {
    if (acc.length === k) {
      out.push(acc.slice());
      return;
    }
    for (let i = start; i < items.length; i++) {
      acc.push(items[i]);
      rec(i + 1, acc);
      acc.pop();
    }
  }
  rec(0, []);
  return out;
}

/** Map LCU/UI assignedPosition onto API role, or null if unknown/empty. */
export function parseLockedApiRole(raw: string | null | undefined): RoleName | null {
  const s = (raw || "").trim().toUpperCase();
  if (!s) return null;
  if (s === "MID" || s === "MIDDLE") return "MIDDLE";
  if (s === "ADC" || s === "BOTTOM") return "BOTTOM";
  if (s === "SUPPORT" || s === "UTILITY") return "UTILITY";
  if (s === "TOP" || s === "JUNGLE") return s;
  return null;
}
