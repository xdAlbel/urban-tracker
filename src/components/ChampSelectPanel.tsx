import { useEffect, useMemo, useRef, useState } from "react";
import {
  activePickCellIds,
  extractBans,
  extractTimer,
  resolveDisplayedChampion,
  resolveLocalPlayerPick,
  timerRemainingMs,
  uiRoleToApiRole,
  type BanEntry,
} from "../lib/champSelect";
import {
  championDisplayNameFromId,
  championIconUrl,
  championNameFromId,
  getDdragonVersion,
  runeIconUrl,
  runeTip,
} from "../lib/ddragon";
import { normalizeRole } from "../lib/matchStats";
import {
  apiRoleToUiRole,
  assignEnemyRoles,
  parseLockedApiRole,
  type EnemyPick,
} from "../lib/roleGuess";
import {
  getDamageSplitsVersion,
  subscribeDamageSplits,
  teamAdApProfile,
} from "../lib/damageSplits";
import {
  getRolePriorsVersion,
  subscribeRolePriors,
} from "../lib/rolePriors";
import { api } from "../lib/tauri";
import type { AppSettings } from "../lib/types";
import {
  dedupeSummonerStats,
  orderSpellsForFlashSlot,
  type FlashSlot,
} from "../lib/summonerSpells";
import {
  urbanChampionCounters,
  urbanChampionMatchup,
  urbanChampionRecommendations,
  urbanChampionWinRates,
  type UrbanChampionRecommendations,
  type UrbanChampionWinRate,
  type UrbanCounterEntry,
  type UrbanLaneMatchup,
  type UrbanRankedStat,
} from "../lib/urbanApi";
import { GameTooltip } from "./GameTooltip";
import { patchMajorMinor } from "../lib/patch";
import {
  ArchetypeTabs,
  shouldShowArchetypeTabs,
} from "./ArchetypeTabs";
import {
  emptyPlayer,
  LANE_ORDER,
  ROLE_ICONS,
  ROLE_ICONS_ENEMY,
  SpellIcon,
  TeamPlayerCell,
  type TeamPlayer,
} from "./TeamPlayerCell";

type Props = {
  session: Record<string, unknown> | null;
  settings: AppSettings;
  /** Full DDragon version e.g. 16.23.1 - converted to major.minor for API. */
  patch: string | null;
};

function RuneIcon({ perkId, size = 22 }: { perkId: number; size?: number }) {
  if (!perkId) return <span className="match-row-slot" />;
  const src = runeIconUrl(perkId);
  const tip = runeTip(perkId);
  if (!src) return <span className="match-row-slot" />;
  const img = <img src={src} alt={tip?.title || ""} width={size} height={size} />;
  if (!tip) return img;
  return <GameTooltip content={tip}>{img}</GameTooltip>;
}

/** Build label from active archetype (API labels; no renaming). */
function activeBuildLabel(recs: UrbanChampionRecommendations | null): string {
  if (!recs) return "Standard";
  const key = (recs.archetype || "standard").trim() || "standard";
  const hit = recs.archetypes?.find((a) => a.key === key);
  if (hit?.label?.trim()) return hit.label.trim();
  if (key === "standard") return "Standard";
  return key.replace(/_/g, " ");
}

/**
 * Alternative index for page naming: top (most-played) has none;
 * next options are 2, 3, …
 */
function runeAlternativeNumber(
  runes: UrbanRankedStat[],
  stat: UrbanRankedStat,
): number | undefined {
  const sorted = [...runes].sort((a, b) => (b.games || 0) - (a.games || 0));
  const idx = sorted.findIndex((r) => r.key === stat.key);
  if (idx <= 0) return undefined;
  return idx + 1;
}

function runePagePayload(
  stat: UrbanRankedStat,
  championName: string,
  opts?: { buildLabel?: string; alternativeNumber?: number },
) {
  const meta = stat.meta ?? {};
  const perks = Array.isArray(meta.perks) ? meta.perks : [];
  const statPerks = Array.isArray(meta.statPerks) ? meta.statPerks : [];
  const champ = championName.trim() || "Unknown";
  const build = (opts?.buildLabel ?? "Standard").trim() || "Standard";
  const alt = opts?.alternativeNumber;
  const altSuffix = alt != null && alt >= 2 ? ` ${alt}` : "";
  return {
    name: `Urban - ${build} ${champ}${altSuffix}`,
    primaryStyleId: Number(meta.primaryStyle) || 0,
    subStyleId: Number(meta.subStyle) || 0,
    selectedPerkIds: [...perks, ...statPerks],
    current: true,
  };
}

function parseTeam(
  session: Record<string, unknown> | null,
  key: string,
  includeRiotId: boolean,
  guessedByCell?: Map<number, string>,
  enemy = false,
): TeamPlayer[] {
  const icons = enemy ? ROLE_ICONS_ENEMY : ROLE_ICONS;
  const team = (session?.[key] as unknown[]) ?? [];
  return team.map((entry, i) => {
    const e = entry as Record<string, unknown>;
    const cellId = Number(e.cellId ?? i);
    const { championId: champId, isHover } = resolveDisplayedChampion(
      e,
      session,
    );
    const championName =
      championNameFromId(champId) ?? (champId > 0 ? String(champId) : "-");
    const icon = champId > 0 ? championIconUrl(champId) : "";
    const assignedRaw = normalizeRole(String(e.assignedPosition ?? ""));
    // normalizeRole maps empty/none → "UNKNOWN" (truthy) - treat as unset.
    const assigned =
      assignedRaw && assignedRaw !== "UNKNOWN" ? assignedRaw : "";
    const guessedUi = guessedByCell?.get(cellId) ?? "";
    const role = assigned || guessedUi;
    const roleGuessed = !assigned && Boolean(guessedUi);
    const gameName = includeRiotId ? String(e.gameName ?? "").trim() : "";
    const tagLine = includeRiotId ? String(e.tagLine ?? "").trim() : "";
    return {
      key: `${key}-${String(e.cellId ?? i)}`,
      cellId,
      champId,
      isHover,
      championName,
      gameName,
      tagLine,
      icon,
      spell1Id: Number(e.spell1Id ?? 0),
      spell2Id: Number(e.spell2Id ?? 0),
      role,
      roleIcon: icons[role] ?? null,
      roleGuessed,
    };
  });
}

const BAN_SLOT_COUNT = 5;

function BanIcons({
  bans,
  mirror = false,
}: {
  bans: BanEntry[];
  mirror?: boolean;
}) {
  const slots: Array<BanEntry | null> = Array.from(
    { length: BAN_SLOT_COUNT },
    (_, i) => bans[i] ?? null,
  );
  return (
    <div className={`champ-select-ban-icons${mirror ? " is-mirror" : ""}`}>
      {slots.map((ban, i) => {
        if (!ban || ban.championId <= 0) {
          return (
            <span
              key={`empty-${i}`}
              className="champ-select-ban-slot is-empty"
              aria-hidden
            />
          );
        }
        const src = championIconUrl(ban.championId);
        const name =
          championNameFromId(ban.championId) ?? String(ban.championId);
        return src ? (
          <GameTooltip
            key={`${ban.championId}-${ban.isHover ? "h" : "l"}-${i}`}
            content={{ title: name }}
          >
            <img
              className={`champ-select-ban-slot${ban.isHover ? " is-hover" : ""}`}
              src={src}
              alt={name}
              width={36}
              height={36}
            />
          </GameTooltip>
        ) : (
          <span
            key={`${ban.championId}-${ban.isHover ? "h" : "l"}-${i}`}
            className={`champ-select-ban-slot is-empty${
              ban.isHover ? " is-hover" : ""
            }`}
          />
        );
      })}
    </div>
  );
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function ChampSelectTimer({
  session,
}: {
  session: Record<string, unknown> | null;
}) {
  const timer = extractTimer(session);
  const [remainingMs, setRemainingMs] = useState(() =>
    timer ? timerRemainingMs(timer) : 0,
  );

  useEffect(() => {
    if (!timer) {
      setRemainingMs(0);
      return;
    }
    if (timer.isInfinite) {
      setRemainingMs(timer.adjustedTimeLeftInPhase);
      return;
    }

    const anchor = timer.internalNowInEpochMs ?? Date.now();
    const base = timer.adjustedTimeLeftInPhase;
    const tick = () => {
      setRemainingMs(Math.max(0, base - (Date.now() - anchor)));
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [
    timer?.adjustedTimeLeftInPhase,
    timer?.internalNowInEpochMs,
    timer?.totalTimeInPhase,
    timer?.phase,
    timer?.isInfinite,
  ]);

  if (!timer) {
    return <div className="champ-select-timer muted">-</div>;
  }

  return (
    <div className="champ-select-timer">
      {timer.isInfinite ? "∞" : formatCountdown(remainingMs)}
    </div>
  );
}

function fmtWrPct(winRate: number | null | undefined): string {
  if (winRate == null || !Number.isFinite(winRate)) return "-";
  return `${Math.round(winRate * 100)}%`;
}

function CounterColumnHeaders({ mirror = false }: { mirror?: boolean }) {
  const wr = <span className="lane-counters-label is-wr">WR</span>;
  const counters = (
    <span className="lane-counters-label is-icons">Counters</span>
  );
  return (
    <div
      className={`lane-counters-headers${mirror ? " is-mirror" : ""}`}
      aria-hidden
    >
      {mirror ? (
        <>
          {counters}
          {wr}
        </>
      ) : (
        <>
          {wr}
          {counters}
        </>
      )}
    </div>
  );
}

function CounterStrip({
  counters,
  empty,
  winRate,
  mirror = false,
}: {
  counters: UrbanCounterEntry[] | undefined;
  empty: boolean;
  winRate?: number | null;
  mirror?: boolean;
}) {
  const shown = empty ? [] : (counters ?? []).slice(0, 3);
  const wr = (
    <span className={`lane-champ-wr${mirror ? " is-enemy" : " is-ally"}`}>
      {empty ? "-" : fmtWrPct(winRate)}
    </span>
  );
  const icons = (
    <div className="lane-counters-icons">
      {[0, 1, 2].map((i) => {
        const entry = shown[i];
        const src = entry ? championIconUrl(entry.enemyChampionId) : "";
        const name = entry
          ? (championNameFromId(entry.enemyChampionId) ??
            String(entry.enemyChampionId))
          : "";
        return src ? (
          <GameTooltip key={entry.enemyChampionId} content={{ title: name }}>
            <img
              className="lane-counter-icon"
              src={src}
              alt={name}
              width={32}
              height={32}
            />
          </GameTooltip>
        ) : (
          <span key={`empty-${i}`} className="lane-counter-empty" />
        );
      })}
    </div>
  );
  return (
    <div className={`lane-counters${mirror ? " is-mirror" : ""}`}>
      <div className="lane-counters-row">
        {mirror ? (
          <>
            {icons}
            {wr}
          </>
        ) : (
          <>
            {wr}
            {icons}
          </>
        )}
      </div>
    </div>
  );
}

export function TeamDamageBar({
  championIds,
  mirror = false,
}: {
  championIds: number[];
  mirror?: boolean;
}) {
  const [splitsVer, setSplitsVer] = useState(getDamageSplitsVersion);
  useEffect(
    () => subscribeDamageSplits(() => setSplitsVer(getDamageSplitsVersion())),
    [],
  );
  const idKey = championIds.filter((id) => id > 0).join(",");
  const profile = useMemo(
    () => teamAdApProfile(championIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- idKey tracks champ set
    [idKey, splitsVer],
  );

  if (!profile) {
    return (
      <div className={`team-damage-bar is-empty${mirror ? " is-enemy" : ""}`}>
        <span className="muted">-</span>
      </div>
    );
  }

  const adPct = Math.round(profile.ad * 100);
  const apPct = Math.max(0, 100 - adPct);
  return (
    <div className={`team-damage-bar${mirror ? " is-enemy" : ""}`}>
      <span className="team-damage-ad">
        <img
          className="team-damage-icon"
          src="/attack_damage.svg"
          alt="AD"
          width={16}
          height={16}
          draggable={false}
        />
        {adPct}%
      </span>
      <div className="team-damage-line">
        <div
          className="team-damage-fill is-ad"
          style={{ width: `${adPct}%` }}
        />
        <div
          className="team-damage-fill is-ap"
          style={{ width: `${apPct}%` }}
        />
      </div>
      <span className="team-damage-ap">
        <img
          className="team-damage-icon"
          src="/magic_damage.svg"
          alt="AP"
          width={16}
          height={16}
          draggable={false}
        />
        {apPct}%
      </span>
    </div>
  );
}

function MatchupBar({ matchup }: { matchup: UrbanLaneMatchup | null }) {
  if (!matchup || matchup.winRate == null) {
    return (
      <div className="lane-matchup is-empty">
        <span className="lane-matchup-label muted">-</span>
        <div className="lane-matchup-line" />
      </div>
    );
  }
  const mine = Math.max(0, Math.min(100, Math.round(matchup.winRate * 100)));
  const theirs = 100 - mine;
  const favor =
    mine > theirs ? "is-ally-favor" : theirs > mine ? "is-enemy-favor" : "";
  return (
    <div className="lane-matchup">
      <span className={`lane-matchup-label${favor ? ` ${favor}` : ""}`}>
        {mine}/{theirs}
      </span>
      <div className="lane-matchup-line">
        <div
          className="lane-matchup-fill is-ally"
          style={{ width: `${mine}%` }}
        />
        <div
          className="lane-matchup-fill is-enemy"
          style={{ width: `${theirs}%` }}
        />
      </div>
    </div>
  );
}

function mostUsedStat(
  stats: UrbanRankedStat[],
): UrbanRankedStat | undefined {
  if (stats.length === 0) return undefined;
  return stats.reduce((best, s) => (s.games > best.games ? s : best));
}

function RuneSuggestionRow({
  stat,
  busy,
  recommended,
  onImport,
}: {
  stat: UrbanRankedStat;
  busy: boolean;
  recommended?: boolean;
  onImport: () => void;
}) {
  const perks = stat.meta?.perks ?? [];
  const keystone = perks[0] ?? 0;
  const primarySubs = perks.slice(1, 4).filter((id) => id > 0);
  const secondaryStyle = Number(stat.meta?.subStyle) || 0;
  const secondaryPerks = perks.slice(4, 6).filter((id) => id > 0);
  const shards = (stat.meta?.statPerks ?? []).filter((id) => id > 0);
  return (
    <div className="build-suggest-item">
      <span className={`build-suggest-rec${recommended ? "" : " is-spacer"}`}>
        {recommended ? "Recommended" : "\u00a0"}
      </span>
      <button
        type="button"
        className={`build-suggest-chip${recommended ? " is-recommended" : ""}`}
        disabled={busy}
        onClick={onImport}
      >
        <div className="build-suggest-runes">
          <div className="build-suggest-rune-tree is-primary">
            <RuneIcon perkId={keystone} size={40} />
            <div className="build-suggest-rune-subs">
              {primarySubs.map((id) => (
                <RuneIcon key={id} perkId={id} size={26} />
              ))}
            </div>
          </div>
          <div className="build-suggest-rune-tree is-secondary">
            {secondaryStyle > 0 ? (
              <RuneIcon perkId={secondaryStyle} size={40} />
            ) : (
              <span className="match-row-slot" />
            )}
            <div className="build-suggest-rune-subs">
              {secondaryPerks.map((id) => (
                <RuneIcon key={id} perkId={id} size={26} />
              ))}
            </div>
          </div>
          {shards.length > 0 ? (
            <div className="build-suggest-shards">
              {shards.slice(0, 3).map((id, i) => (
                <RuneIcon key={`${id}-${i}`} perkId={id} size={18} />
              ))}
            </div>
          ) : null}
        </div>
      </button>
    </div>
  );
}

function SpellSuggestionRow({
  spells,
  busy,
  recommended,
  onImport,
}: {
  spells: number[];
  busy: boolean;
  recommended?: boolean;
  onImport: () => void;
}) {
  return (
    <div className="build-suggest-item">
      <span className={`build-suggest-rec${recommended ? "" : " is-spacer"}`}>
        {recommended ? "Recommended" : "\u00a0"}
      </span>
      <button
        type="button"
        className={`build-suggest-chip${recommended ? " is-recommended" : ""}`}
        disabled={busy}
        onClick={onImport}
      >
        <div className="build-suggest-spells">
          {spells.slice(0, 2).map((id, i) => (
            <SpellIcon key={`${id}-${i}`} spellId={id} size={32} />
          ))}
        </div>
      </button>
    </div>
  );
}

export function ChampSelectPanel({ session, settings, patch }: Props) {
  const bans = extractBans(session);
  const [priorsVersion, setPriorsVersion] = useState(getRolePriorsVersion);

  useEffect(() => subscribeRolePriors(() => setPriorsVersion(getRolePriorsVersion())), []);

  const enemyGuessedRoles = useMemo(() => {
    const team = (session?.theirTeam as unknown[]) ?? [];
    const picks: EnemyPick[] = [];
    for (let i = 0; i < team.length; i++) {
      const e = team[i] as Record<string, unknown>;
      const cellId = Number(e.cellId ?? i);
      const { championId } = resolveDisplayedChampion(e, session);
      if (championId <= 0) continue;
      picks.push({
        cellId,
        championId,
        lockedApiRole: parseLockedApiRole(String(e.assignedPosition ?? "")),
      });
    }
    const assigned = assignEnemyRoles(picks);
    const ui = new Map<number, string>();
    for (const [cellId, apiRole] of assigned) {
      ui.set(cellId, apiRoleToUiRole(apiRole));
    }
    return ui;
  }, [session, priorsVersion]);

  const allies = useMemo(
    () => parseTeam(session, "myTeam", true),
    [session],
  );
  const enemies = useMemo(
    () => parseTeam(session, "theirTeam", false, enemyGuessedRoles, true),
    [session, enemyGuessedRoles],
  );

  /** Manual enemy lane order - drag override on top of guessed roles. */
  const [enemyRoleOverrides, setEnemyRoleOverrides] = useState<
    Record<string, string>
  >({});
  const [draggingEnemyKey, setDraggingEnemyKey] = useState<string | null>(null);
  const [dropTargetRole, setDropTargetRole] = useState<string | null>(null);
  const draggingEnemyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!session) {
      setEnemyRoleOverrides({});
      draggingEnemyKeyRef.current = null;
      setDraggingEnemyKey(null);
      setDropTargetRole(null);
      return;
    }
    const alive = new Set(enemies.map((e) => e.key));
    setEnemyRoleOverrides((prev) => {
      const next: Record<string, string> = {};
      let changed = false;
      for (const [key, role] of Object.entries(prev)) {
        if (alive.has(key)) next[key] = role;
        else changed = true;
      }
      return changed || Object.keys(next).length !== Object.keys(prev).length
        ? next
        : prev;
    });
  }, [session, enemies]);

  const enemiesPlaced = useMemo(() => {
    return enemies.map((e) => {
      const override = enemyRoleOverrides[e.key];
      if (!override || override === e.role) return e;
      return {
        ...e,
        role: override,
        roleIcon: ROLE_ICONS_ENEMY[override] ?? null,
        roleGuessed: true,
      };
    });
  }, [enemies, enemyRoleOverrides]);

  const pickingCellIds = useMemo(
    () => activePickCellIds(session),
    [session],
  );

  const lanes = useMemo(() => {
    // Ally rows follow LCU myTeam order - never reshuffle allies to enemies.
    const rows = allies.map((ally, index) => {
      const softRole = LANE_ORDER[index] ?? "TOP";
      const role =
        ally.role && (LANE_ORDER as readonly string[]).includes(ally.role)
          ? ally.role
          : softRole;
      return {
        role,
        ally:
          ally.role === role
            ? ally
            : {
                ...ally,
                role,
                roleIcon: ally.roleIcon ?? ROLE_ICONS[role] ?? null,
              },
        enemy: emptyPlayer(role, true, index),
        apiRole: uiRoleToApiRole(role),
      };
    });

    while (rows.length < LANE_ORDER.length) {
      const index = rows.length;
      const role = LANE_ORDER[index];
      rows.push({
        role,
        ally: emptyPlayer(role, false, index),
        enemy: emptyPlayer(role, true, index),
        apiRole: uiRoleToApiRole(role),
      });
    }

    const takenEnemy = new Set<string>();
    for (const row of rows) {
      const enemyMatch =
        enemiesPlaced.find(
          (p) => p.role === row.role && !takenEnemy.has(p.key),
        ) ?? null;
      if (!enemyMatch) continue;
      takenEnemy.add(enemyMatch.key);
      row.enemy = enemyMatch;
    }

    // Leftover enemies keep theirTeam order into empty enemy seats only.
    const enemyLeftovers = enemiesPlaced.filter((e) => !takenEnemy.has(e.key));
    let ei = 0;
    for (const row of rows) {
      if (row.enemy.champId > 0 || ei >= enemyLeftovers.length) continue;
      const e = enemyLeftovers[ei++];
      takenEnemy.add(e.key);
      row.enemy = {
        ...e,
        role: row.role,
        roleIcon: ROLE_ICONS_ENEMY[row.role] ?? null,
        roleGuessed: true,
      };
    }
    return rows;
  }, [allies, enemiesPlaced]);

  const lanesRef = useRef(lanes);
  lanesRef.current = lanes;

  function moveEnemyToRole(dragKey: string, targetRole: string) {
    const current = lanesRef.current;
    const fromLane = current.find((l) => l.enemy.key === dragKey);
    if (!fromLane || fromLane.role === targetRole) return;
    const occupant = current.find(
      (l) => l.role === targetRole && l.enemy.champId > 0,
    )?.enemy;

    setEnemyRoleOverrides((prev) => {
      const next = { ...prev };
      next[dragKey] = targetRole;
      if (occupant && occupant.key !== dragKey) {
        next[occupant.key] = fromLane.role;
      }
      return next;
    });
  }

  function enemySlotRoleAt(clientX: number, clientY: number): string | null {
    const el = document.elementFromPoint(clientX, clientY);
    const slot = el?.closest(".champ-select-enemy-slot");
    if (!(slot instanceof HTMLElement)) return null;
    return slot.dataset.role ?? null;
  }

  function endEnemyReorder(clientX: number, clientY: number) {
    const key = draggingEnemyKeyRef.current;
    const role = enemySlotRoleAt(clientX, clientY);
    draggingEnemyKeyRef.current = null;
    setDraggingEnemyKey(null);
    setDropTargetRole(null);
    if (key && role) moveEnemyToRole(key, role);
  }

  useEffect(() => {
    if (!draggingEnemyKey) return;

    function onMove(e: PointerEvent) {
      const role = enemySlotRoleAt(e.clientX, e.clientY);
      setDropTargetRole((cur) => (cur === role ? cur : role));
    }
    function onUp(e: PointerEvent) {
      endEnemyReorder(e.clientX, e.clientY);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [draggingEnemyKey]);

  const [countersByKey, setCountersByKey] = useState<
    Record<string, UrbanCounterEntry[]>
  >({});
  const [matchupByKey, setMatchupByKey] = useState<
    Record<string, UrbanLaneMatchup>
  >({});
  const [wrByChampKey, setWrByChampKey] = useState<
    Record<string, UrbanChampionWinRate>
  >({});
  const countersCacheRef = useRef(countersByKey);
  countersCacheRef.current = countersByKey;
  const matchupCacheRef = useRef(matchupByKey);
  matchupCacheRef.current = matchupByKey;
  const wrCacheRef = useRef(wrByChampKey);
  wrCacheRef.current = wrByChampKey;

  const local = useMemo(
    () => resolveLocalPlayerPick(session, normalizeRole),
    [session],
  );

  const apiPatch = patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());

  const [recs, setRecs] = useState<UrbanChampionRecommendations | null>(null);
  const [archetype, setArchetype] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const lastAutoRune = useRef<string>("");
  const lastAutoSpell = useRef<string>("");
  const fetchGen = useRef(0);
  const lastChampRef = useRef<number>(0);

  useEffect(() => {
    const id = local?.championId ?? 0;
    if (id !== lastChampRef.current) {
      lastChampRef.current = id;
      setArchetype(null);
    }
  }, [local?.championId]);

  useEffect(() => {
    if (!local || local.championId <= 0 || !local.apiRole || !apiPatch) {
      setRecs(null);
      setArchetype(null);
      setLoadError(null);
      return;
    }

    const baseUrl = (settings.urbanApiBaseUrl || "").trim();
    if (!baseUrl) {
      setLoadError("Set Urban API base URL in Settings.");
      return;
    }

    const gen = ++fetchGen.current;
    const handle = window.setTimeout(() => {
      urbanChampionRecommendations(baseUrl, {
        championId: local.championId,
        patch: apiPatch,
        role: local.apiRole,
        tier: "EMERALD_PLUS",
        limit: 3,
        ...(archetype ? { archetype } : {}),
      })
        .then((data) => {
          if (fetchGen.current !== gen) return;
          setRecs(data);
          setLoadError(null);
        })
        .catch((e) => {
          if (fetchGen.current !== gen) return;
          setRecs(null);
          setLoadError(String(e));
        });
    }, 180);

    return () => window.clearTimeout(handle);
  }, [
    local?.championId,
    local?.apiRole,
    apiPatch,
    settings.urbanApiBaseUrl,
    archetype,
  ]);

  useEffect(() => {
    const baseUrl = (settings.urbanApiBaseUrl || "").trim();
    if (!baseUrl || !apiPatch) return;

    const needed = new Map<string, { championId: number; role: string }>();
    const champIds = new Set<number>();
    const matchupJobs: Array<{
      key: string;
      championId: number;
      enemyChampionId: number;
      role: string;
    }> = [];

    for (const lane of lanes) {
      if (lane.ally.champId > 0) {
        champIds.add(lane.ally.champId);
        needed.set(`${apiPatch}:${lane.ally.champId}:${lane.apiRole}`, {
          championId: lane.ally.champId,
          role: lane.apiRole,
        });
      }
      if (lane.enemy.champId > 0) {
        champIds.add(lane.enemy.champId);
        needed.set(`${apiPatch}:${lane.enemy.champId}:${lane.apiRole}`, {
          championId: lane.enemy.champId,
          role: lane.apiRole,
        });
      }
      if (lane.ally.champId > 0 && lane.enemy.champId > 0) {
        matchupJobs.push({
          key: `${apiPatch}:${lane.ally.champId}:${lane.enemy.champId}:${lane.apiRole}`,
          championId: lane.ally.champId,
          enemyChampionId: lane.enemy.champId,
          role: lane.apiRole,
        });
      }
    }

    let cancelled = false;
    const handle = window.setTimeout(() => {
      void (async () => {
        const counterJobs = [...needed.entries()].filter(
          ([key]) => !(key in countersCacheRef.current),
        );
        const pendingMatchups = matchupJobs.filter(
          (job) => !(job.key in matchupCacheRef.current),
        );
        const pendingWrIds = [...champIds].filter(
          (id) => !( `${apiPatch}:${id}` in wrCacheRef.current),
        );
        if (
          counterJobs.length === 0 &&
          pendingMatchups.length === 0 &&
          pendingWrIds.length === 0
        ) {
          return;
        }

        const nextCounters: Record<string, UrbanCounterEntry[]> = {};
        const nextMatchups: Record<string, UrbanLaneMatchup> = {};
        const nextWr: Record<string, UrbanChampionWinRate> = {};
        await Promise.all([
          ...counterJobs.map(async ([key, job]) => {
            try {
              const data = await urbanChampionCounters(baseUrl, {
                championId: job.championId,
                patch: apiPatch,
                role: job.role,
                limit: 3,
              });
              nextCounters[key] = data.counters;
            } catch {
              nextCounters[key] = [];
            }
          }),
          ...pendingMatchups.map(async (job) => {
            try {
              nextMatchups[job.key] = await urbanChampionMatchup(baseUrl, {
                championId: job.championId,
                enemyChampionId: job.enemyChampionId,
                patch: apiPatch,
                role: job.role,
              });
            } catch {
              /* leave missing */
            }
          }),
          (async () => {
            if (pendingWrIds.length === 0) return;
            try {
              const rows = await urbanChampionWinRates(baseUrl, {
                championIds: pendingWrIds,
                patch: apiPatch,
              });
              for (const row of rows) {
                nextWr[`${apiPatch}:${row.championId}`] = row;
              }
            } catch {
              /* leave missing */
            }
          })(),
        ]);
        if (cancelled) return;
        if (Object.keys(nextCounters).length > 0) {
          setCountersByKey((prev) => ({ ...prev, ...nextCounters }));
        }
        if (Object.keys(nextMatchups).length > 0) {
          setMatchupByKey((prev) => ({ ...prev, ...nextMatchups }));
        }
        if (Object.keys(nextWr).length > 0) {
          setWrByChampKey((prev) => ({ ...prev, ...nextWr }));
        }
      })();
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [lanes, apiPatch, settings.urbanApiBaseUrl]);

  async function importRune(stat: UrbanRankedStat) {
    setBusyKey(`rune:${stat.key}`);
    setStatusMsg(null);
    const champName =
      local && local.championId > 0
        ? (championDisplayNameFromId(local.championId) ??
          championNameFromId(local.championId) ??
          String(local.championId))
        : "Unknown";
    const buildLabel = activeBuildLabel(recs);
    const alternativeNumber = recs
      ? runeAlternativeNumber(recs.runes, stat)
      : undefined;
    const archKey = recs?.archetype || "standard";
    try {
      await api.lcuApplyRunePage(
        runePagePayload(stat, champName, { buildLabel, alternativeNumber }),
      );
      lastAutoRune.current = `${local?.championId}:${archKey}:${stat.key}`;
    } catch (e) {
      setStatusMsg(`Rune import failed: ${String(e)}`);
    } finally {
      setBusyKey(null);
    }
  }

  const flashSlot: FlashSlot =
    settings.preferredFlashSlot === "D" ? "D" : "F";

  const summonerStats = useMemo(
    () => (recs ? dedupeSummonerStats(recs.summoners) : []),
    [recs],
  );

  async function importSpells(stat: UrbanRankedStat) {
    const raw = stat.meta?.spells ?? [];
    if (raw.length < 2) return;
    const [s1, s2] = orderSpellsForFlashSlot(raw, flashSlot);
    setBusyKey(`spell:${stat.key}`);
    setStatusMsg(null);
    const archKey = recs?.archetype || "standard";
    try {
      await api.lcuApplySummonerSpells(s1, s2);
      lastAutoSpell.current = `${local?.championId}:${archKey}:${stat.key}:${flashSlot}`;
    } catch (e) {
      setStatusMsg(`Summoner import failed: ${String(e)}`);
    } finally {
      setBusyKey(null);
    }
  }

  // Auto-import top suggestions when toggles are on (also on build change via new recs).
  useEffect(() => {
    if (!recs || !local || local.championId <= 0) return;

    const archKey = recs.archetype || "standard";
    const topRune = mostUsedStat(recs.runes);
    if (settings.autoImportRunes && topRune) {
      const autoKey = `${local.championId}:${archKey}:${topRune.key}`;
      if (lastAutoRune.current !== autoKey) {
        lastAutoRune.current = autoKey;
        void importRune(topRune);
      }
    }

    const topSpell = mostUsedStat(summonerStats);
    if (settings.autoImportSummoners && topSpell) {
      const autoKey = `${local.championId}:${archKey}:${topSpell.key}:${flashSlot}`;
      if (lastAutoSpell.current !== autoKey) {
        lastAutoSpell.current = autoKey;
        void importSpells(topSpell);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run on new recs / settings / champ
  }, [
    recs,
    summonerStats,
    local?.championId,
    settings.autoImportRunes,
    settings.autoImportSummoners,
    flashSlot,
  ]);

  const recRuneKey = recs ? mostUsedStat(recs.runes)?.key : undefined;
  const recSpellKey = mostUsedStat(summonerStats)?.key;
  const showBuildTabs = shouldShowArchetypeTabs(recs?.archetypes);

  const allyChampIds = useMemo(
    () => lanes.map((l) => l.ally.champId).filter((id) => id > 0),
    [lanes],
  );
  const enemyChampIds = useMemo(
    () => lanes.map((l) => l.enemy.champId).filter((id) => id > 0),
    [lanes],
  );

  return (
    <div className={`champ-select${draggingEnemyKey ? " is-reordering" : ""}`}>
      {!session ? (
        <p className="muted">Champ select session not available yet.</p>
      ) : (
        <>
          <div className="champ-select-topbar">
            <div className="champ-select-topbar-heading">
              <h3>My team</h3>
              <BanIcons bans={bans.ally} />
            </div>
            <ChampSelectTimer session={session} />
            <div className="champ-select-topbar-heading is-enemy">
              <BanIcons bans={bans.enemy} mirror />
              <h3 className="is-enemy">Enemy team</h3>
            </div>
            <div className="champ-select-topbar-damage">
              <TeamDamageBar championIds={allyChampIds} />
            </div>
            <div className="champ-select-topbar-damage is-enemy">
              <TeamDamageBar championIds={enemyChampIds} mirror />
            </div>
          </div>

          <div className="champ-select-lanes">
            <div className="champ-select-lane is-headers" aria-hidden>
              <span />
              <CounterColumnHeaders />
              <span />
              <CounterColumnHeaders mirror />
              <span />
            </div>
            {lanes.map((lane) => {
              const allyKey =
                lane.ally.champId > 0 && apiPatch
                  ? `${apiPatch}:${lane.ally.champId}:${lane.apiRole}`
                  : "";
              const enemyKey =
                lane.enemy.champId > 0 && apiPatch
                  ? `${apiPatch}:${lane.enemy.champId}:${lane.apiRole}`
                  : "";
              const matchKey =
                lane.ally.champId > 0 && lane.enemy.champId > 0 && apiPatch
                  ? `${apiPatch}:${lane.ally.champId}:${lane.enemy.champId}:${lane.apiRole}`
                  : "";
              const isDropTarget =
                draggingEnemyKey != null &&
                dropTargetRole === lane.role &&
                draggingEnemyKey !== lane.enemy.key;
              return (
                <div key={lane.ally.key} className="champ-select-lane">
                  <TeamPlayerCell
                    player={lane.ally}
                    isPicking={pickingCellIds.has(lane.ally.cellId)}
                  />
                  <CounterStrip
                    counters={allyKey ? countersByKey[allyKey] : undefined}
                    empty={lane.ally.champId <= 0}
                    winRate={
                      lane.ally.champId > 0 && apiPatch
                        ? wrByChampKey[`${apiPatch}:${lane.ally.champId}`]
                            ?.winRate
                        : null
                    }
                  />
                  <MatchupBar
                    matchup={matchKey ? matchupByKey[matchKey] ?? null : null}
                  />
                  <CounterStrip
                    counters={enemyKey ? countersByKey[enemyKey] : undefined}
                    empty={lane.enemy.champId <= 0}
                    mirror
                    winRate={
                      lane.enemy.champId > 0 && apiPatch
                        ? wrByChampKey[`${apiPatch}:${lane.enemy.champId}`]
                            ?.winRate
                        : null
                    }
                  />
                  <div
                    className={`champ-select-enemy-slot${isDropTarget ? " is-drop-target" : ""}`}
                    data-role={lane.role}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || lane.enemy.champId <= 0) return;
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      draggingEnemyKeyRef.current = lane.enemy.key;
                      setDraggingEnemyKey(lane.enemy.key);
                      setDropTargetRole(lane.role);
                    }}
                  >
                    <TeamPlayerCell
                      player={lane.enemy}
                      mirror
                      reorderable
                      showSpells={false}
                      isPicking={pickingCellIds.has(lane.enemy.cellId)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <div className="champ-select-runes">
        {!local || local.championId <= 0 ? (
          <p className="muted champ-select-builds-empty">
            Hover or pick a champion to see builds.
          </p>
        ) : loadError ? (
          <p className="error">{loadError}</p>
        ) : !recs ? (
          <p className="muted">Loading recommendations…</p>
        ) : (
          <div
            className={`loadout-groups${showBuildTabs ? " has-build" : ""}`}
          >
            {showBuildTabs ? (
              <div className="loadout-group is-build">
                <p className="loadout-group-label">Build</p>
                <ArchetypeTabs
                  archetypes={recs.archetypes!}
                  activeKey={recs.archetype}
                  onSelect={setArchetype}
                />
              </div>
            ) : null}
            <div className="loadout-group is-runes">
              <p className="loadout-group-label">Runes</p>
              {recs.runes.length === 0 ? (
                <p className="muted">No rune data yet.</p>
              ) : (
                <div className="build-suggest-chips">
                  {recs.runes.map((r) => (
                    <RuneSuggestionRow
                      key={r.key}
                      stat={r}
                      recommended={r.key === recRuneKey}
                      busy={busyKey === `rune:${r.key}`}
                      onImport={() => void importRune(r)}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="loadout-group is-spells">
              <p className="loadout-group-label">Spells</p>
              {summonerStats.length === 0 ? (
                <p className="muted">No summoner data yet.</p>
              ) : (
                <div className="build-suggest-chips">
                  {summonerStats.map((s) => {
                    const ordered = orderSpellsForFlashSlot(
                      s.meta?.spells ?? [],
                      flashSlot,
                    );
                    return (
                      <SpellSuggestionRow
                        key={s.key}
                        spells={ordered}
                        recommended={s.key === recSpellKey}
                        busy={busyKey === `spell:${s.key}`}
                        onImport={() => void importSpells(s)}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {recs?.fallbackRole ? (
          <p className="muted build-suggest-note">
            Showing primary role fallback ({recs.fallbackRole}).
          </p>
        ) : null}
        {statusMsg ? <p className="error">{statusMsg}</p> : null}
      </div>
    </div>
  );
}
