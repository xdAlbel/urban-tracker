import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  BuildPurchaseTracker,
  resolveBuildPlan,
  assembleSkillPath,
  starterDisplayStacks,
  type AssembledSkillPath,
  type BuildStep,
} from "../lib/buildSuggest";
import {
  abilityIconUrl,
  abilityTip,
  championIconUrl,
  championIdFromName,
  championNameFromId,
  getDdragonVersion,
  itemGold,
  itemIsConsumable,
  itemTip,
  loadChampionAbilities,
  liveSpellIconOverride,
  spellKeyFromLive,
} from "../lib/ddragon";
import { normalizeRole } from "../lib/matchStats";
import { patchMajorMinor } from "../lib/patch";
import {
  apiRoleToUiRole,
  assignEnemyRoles,
  parseLockedApiRole,
  type EnemyPick,
} from "../lib/roleGuess";
import {
  clearLiveRecsCache,
  liveRecsCacheKey,
  setLiveRecsCache,
} from "../lib/liveRecsCache";
import {
  buildInventoryItemIds,
  liveApiRole,
  type LiveData,
  type LivePlayer,
} from "../lib/overlayHud";
import {
  getRolePriorsVersion,
  subscribeRolePriors,
} from "../lib/rolePriors";
import { teamAdApProfile } from "../lib/damageSplits";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import { api } from "../lib/tauri";
import type { AppSettings } from "../lib/types";
import {
  urbanChampionRecommendations,
  type UrbanAdaptiveProfile,
  type UrbanChampionRecommendations,
} from "../lib/urbanApi";
import { GameTooltip } from "./GameTooltip";
import {
  ArchetypeTabs,
  shouldShowArchetypeTabs,
} from "./ArchetypeTabs";
import { ItemIcon } from "./ItemIcon";
import { TeamDamageBar } from "./ChampSelectPanel";
import {
  emptyPlayer,
  LANE_ORDER,
  ROLE_ICONS,
  ROLE_ICONS_ENEMY,
  TeamPlayerCell,
  type TeamPlayer,
} from "./TeamPlayerCell";

type LaneEconomy = {
  gold: number;
  cs: number;
};

type LiveLane = {
  role: string;
  ally: TeamPlayer;
  enemy: TeamPlayer;
  allyEco: LaneEconomy;
  enemyEco: LaneEconomy;
};

type Props = {
  settings: AppSettings;
  patch: string | null;
};

const SKILL_ROWS = ["Q", "W", "E", "R"] as const;

function formatTime(seconds?: number) {
  if (seconds == null) return "-";
  const s = Math.floor(seconds);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

function liveUiRole(player: LivePlayer): string {
  const raw = normalizeRole(player.position || player.rawPosition || "");
  return raw && raw !== "UNKNOWN" ? raw : "";
}

type ItemStack = { count: number; unit: number };

/** Per-player running gold for consumables already used (left inventory). */
type ConsumableGoldTrack = {
  stacks: Map<number, ItemStack>;
  spent: number;
};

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

/** Prefer Data Dragon gold.total — Live Client price is often combine cost only. */
function itemUnitGold(id: number, livePrice?: number): number {
  const fromDdragon = itemGold(id);
  if (fromDdragon > 0) return fromDdragon;
  if (typeof livePrice === "number" && livePrice > 0) return livePrice;
  return 0;
}

function itemStacks(
  player: LivePlayer | null | undefined,
): Map<number, ItemStack> {
  const stacks = new Map<number, ItemStack>();
  if (!player?.items?.length) return stacks;
  for (const it of player.items) {
    const id = it.itemID ?? 0;
    if (id <= 0) continue;
    const count = Math.max(1, Number(it.count) || 1);
    const unit = itemUnitGold(id, it.price);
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

function stacksGold(stacks: Map<number, ItemStack>): number {
  let total = 0;
  for (const { count, unit } of stacks.values()) total += unit * count;
  return total;
}

/**
 * Inventory gold + gold already spent on consumables that left the inventory.
 * O(items) per player; track map is mutated in place via ref.
 */
function economyGold(
  player: LivePlayer,
  key: string,
  tracks: Map<string, ConsumableGoldTrack>,
): number {
  const next = itemStacks(player);
  const inv = stacksGold(next);
  let track = tracks.get(key);
  if (!track) {
    tracks.set(key, { stacks: next, spent: 0 });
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

function emptyEco(): LaneEconomy {
  return { gold: 0, cs: 0 };
}

function mapLivePlayer(
  p: LivePlayer,
  index: number,
  enemy: boolean,
  tracks: Map<string, ConsumableGoldTrack>,
): { player: TeamPlayer; eco: LaneEconomy } {
  const icons = enemy ? ROLE_ICONS_ENEMY : ROLE_ICONS;
  const champId =
    championIdFromName(p.championName) ??
    championIdFromName(p.rawChampionName) ??
    0;
  const role = liveUiRole(p);
  const gameName = (p.riotIdGameName || p.summonerName || "").trim();
  const tagLine = (p.riotIdTagLine || "").trim();
  const ecoKey = liveEconomyKey(p, enemy, index);
  return {
    player: {
      key: `live-${enemy ? "enemy" : "ally"}-${p.summonerName ?? index}`,
      cellId: index,
      champId,
      isHover: false,
      championName:
        championNameFromId(champId) ??
        p.championName ??
        (champId > 0 ? String(champId) : "-"),
      gameName,
      tagLine,
      icon: champId > 0 ? championIconUrl(champId) : "",
      spell1Id: spellKeyFromLive(p.summonerSpells?.summonerSpellOne),
      spell2Id: spellKeyFromLive(p.summonerSpells?.summonerSpellTwo),
      spell1Icon: liveSpellIconOverride(p.summonerSpells?.summonerSpellOne),
      spell2Icon: liveSpellIconOverride(p.summonerSpells?.summonerSpellTwo),
      role,
      roleIcon: role ? (icons[role] ?? null) : null,
      roleGuessed: false,
    },
    eco: {
      gold: economyGold(p, ecoKey, tracks),
      cs: Number(p.scores?.creepScore) || 0,
    },
  };
}

const BUILD_ITEM_SIZE = 40;

function itemStackLabel(stacks: Array<{ id: number; count: number }>): string {
  return stacks
    .map(({ id, count }) => {
      const title = itemTip(id)?.title;
      if (!title) return null;
      return count > 1 ? `${title} x${count}` : title;
    })
    .filter(Boolean)
    .join(" + ");
}

function BuildOptionRow({
  itemIds,
  winRate,
  games,
  primary,
  spine,
  starterPotionCount,
}: {
  itemIds: number[];
  winRate: number;
  games?: number;
  primary?: boolean;
  spine?: boolean;
  /** Starter step: apply response-wide Health Potion count (1 or 2). */
  starterPotionCount?: number;
}) {
  const stacks =
    starterPotionCount != null
      ? starterDisplayStacks(itemIds, starterPotionCount)
      : itemIds.map((id) => ({ id, count: 1 }));
  const name = itemStackLabel(stacks) || "Unknown item";
  const wrPct = Math.round((winRate || 0) * 100);
  const gameCount = Math.max(0, Math.round(games || 0));
  return (
    <div
      className={`build-step-option-row${primary ? " is-primary" : ""}${spine ? " is-spine" : ""}`}
    >
      <div className="build-step-option-icons">
        {stacks.map(({ id, count }) => (
          <ItemIcon
            key={`${id}-${count}`}
            itemId={id}
            size={BUILD_ITEM_SIZE}
            count={count}
          />
        ))}
      </div>
      <div className="build-step-option-meta">
        <span className="build-step-option-name">{name}</span>
        <span className="build-step-option-wr muted">{wrPct}% WR</span>
        {spine && gameCount > 0 ? (
          <span className="build-step-option-games muted">
            {gameCount.toLocaleString()} games
          </span>
        ) : null}
      </div>
    </div>
  );
}

function BuildStepsView({ steps }: { steps: BuildStep[] }) {
  return (
    <div className="build-steps">
      <div className="build-steps-row">
        {steps.map((step, stepIdx) => {
          const primary =
            step.options.find((o) => o.recommended) ?? step.options[0];
          const alts = step.options.filter((o) => o !== primary);
          return (
            <Fragment key={step.id}>
              {stepIdx > 0 ? (
                <div className="build-step-sep-col" aria-hidden>
                  <span className="build-step-sep-spacer" />
                  <span className="build-suggest-arrow build-step-sep">›</span>
                </div>
              ) : null}
              <div className="build-step-body">
                <span className="build-step-label muted">{step.label}</span>
                {primary ? (
                  <BuildOptionRow
                    itemIds={primary.itemIds}
                    winRate={primary.winRate}
                    games={primary.games}
                    primary
                    spine={primary.spine}
                    starterPotionCount={step.starterPotionCount}
                  />
                ) : null}
                {alts.length > 0 ? (
                  <div className="build-step-options">
                    {alts.map((opt) => (
                      <BuildOptionRow
                        key={opt.key}
                        itemIds={opt.itemIds}
                        winRate={opt.winRate}
                        games={opt.games}
                        starterPotionCount={step.starterPotionCount}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

function LaneEconomyBar({
  allyGold,
  enemyGold,
  allyCs,
  enemyCs,
}: {
  allyGold: number;
  enemyGold: number;
  allyCs: number;
  enemyCs: number;
}) {
  const total = allyGold + enemyGold;
  if (total <= 0 && allyCs === 0 && enemyCs === 0) {
    return (
      <div className="lane-matchup is-empty">
        <span className="lane-matchup-label muted">-</span>
        <div className="lane-matchup-line" />
        <span className="lane-economy-cs muted">0 / 0</span>
      </div>
    );
  }

  const diff = allyGold - enemyGold;
  const allyShare =
    total <= 0 ? 50 : Math.max(0, Math.min(100, Math.round((allyGold / total) * 100)));
  const enemyShare = 100 - allyShare;
  const favor =
    diff > 0 ? "is-ally-favor" : diff < 0 ? "is-enemy-favor" : "";
  const label =
    diff === 0 ? "0" : `${diff > 0 ? "+" : ""}${Math.round(diff)}`;
  const goldIcon =
    diff < 0 ? "/gold_icon_enemy.svg" : "/gold_icon_ally.svg";

  return (
    <div className="lane-matchup lane-economy">
      <span className={`lane-matchup-label${favor ? ` ${favor}` : ""}`}>
        {label}
        <img
          className="gold-diff-icon"
          src={goldIcon}
          alt=""
          width={12}
          height={12}
          draggable={false}
        />
      </span>
      <div className="lane-matchup-line">
        <div
          className="lane-matchup-fill is-ally"
          style={{ width: `${allyShare}%` }}
        />
        <div
          className="lane-matchup-fill is-enemy"
          style={{ width: `${enemyShare}%` }}
        />
      </div>
      <span className="lane-economy-cs muted">
        {allyCs} / {enemyCs}
      </span>
    </div>
  );
}

function useAbilityReady(championId: number, slot: string) {
  const [ready, setReady] = useState(() =>
    Boolean(abilityIconUrl(championId, slot)),
  );

  useEffect(() => {
    let cancelled = false;
    if (abilityIconUrl(championId, slot)) {
      setReady(true);
      return;
    }
    void loadChampionAbilities(championId).then(() => {
      if (!cancelled) setReady(Boolean(abilityIconUrl(championId, slot)));
    });
    return () => {
      cancelled = true;
    };
  }, [championId, slot]);

  return ready;
}

function SkillSlotMark({
  championId,
  slot,
  size = 28,
}: {
  championId: number;
  slot: string;
  size?: number;
}) {
  const ready = useAbilityReady(championId, slot);
  const key = slot.trim().toUpperCase();
  const src = ready ? abilityIconUrl(championId, slot) : "";
  const tip = ready ? abilityTip(championId, slot) : null;
  const mark = (
    <span className="skill-slot-mark" style={{ width: size, height: size }}>
      {src ? (
        <img
          src={src}
          alt={key}
          width={size}
          height={size}
          className="skill-ability-icon"
          draggable={false}
        />
      ) : (
        <span
          className="skill-ability-fallback"
          style={{ width: size, height: size }}
          aria-hidden
        />
      )}
      <span className="skill-slot-key">{key}</span>
    </span>
  );

  return tip ? <GameTooltip content={tip}>{mark}</GameTooltip> : mark;
}

function SkillRowLabel({
  championId,
  slot,
  size = 36,
}: {
  championId: number;
  slot: string;
  size?: number;
}) {
  const ready = useAbilityReady(championId, slot);
  const name = ready ? abilityTip(championId, slot)?.title : null;
  return (
    <div className="skill-order-row-icon">
      <SkillSlotMark championId={championId} slot={slot} size={size} />
      <span className="skill-order-ability-name">
        {name || slot.trim().toUpperCase()}
      </span>
    </div>
  );
}

function SkillOrderView({
  path,
  championId,
  level,
}: {
  path: AssembledSkillPath;
  championId: number;
  /** Live Client champion level (1–18); drives done / next / future cells. */
  level: number;
}) {
  const slots = path.slots;
  const priority = (path.priority ?? "")
    .split(">")
    .map((s) => s.trim())
    .filter(Boolean);
  const lvl = Math.max(0, Math.min(18, Math.floor(level) || 0));

  if (priority.length === 0 && slots.length === 0) return null;

  const games = Math.max(0, Math.round(path.games || 0));
  const wrPct = Math.round((path.winRate || 0) * 100);

  return (
    <div className="skill-order-view">
      {priority.length > 0 ? (
        <div className="skill-priority-block">
          <span className="build-step-label muted">Skill priority</span>
          <div className="skill-priority-row">
            {priority.map((letter, i) => (
              <span key={`${letter}-${i}`} className="skill-priority-part">
                {i > 0 ? (
                  <span className="skill-order-arrow" aria-hidden>
                    ›
                  </span>
                ) : null}
                <SkillSlotMark
                  championId={championId}
                  slot={letter}
                  size={40}
                />
              </span>
            ))}
          </div>
          {games > 0 ? (
            <div className="skill-priority-stats">
              <span className="skill-priority-wr">{wrPct}% WR</span>
              <span className="skill-priority-games muted">
                {games.toLocaleString()} games
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {slots.length > 0 ? (
        <div className="skill-path-block">
          <span className="build-step-label muted">Skill order</span>
          <div
            className="skill-order-board"
            style={{
              gridTemplateColumns: `auto repeat(${slots.length}, minmax(0, 1fr))`,
            }}
          >
            {SKILL_ROWS.map((row) => [
              <SkillRowLabel
                key={`${row}-icon`}
                championId={championId}
                slot={row}
                size={36}
              />,
              ...slots.map((slot, col) => {
                const filled = slot === row;
                const skillLevel = col + 1;
                const phase =
                  lvl <= 0
                    ? ""
                    : skillLevel <= lvl
                      ? "is-done"
                      : skillLevel === lvl + 1
                        ? "is-next"
                        : "is-future";
                return (
                  <div
                    key={`${row}-${col}`}
                    className={`skill-order-cell${filled ? " is-filled" : ""}${phase ? ` ${phase}` : ""}`}
                  >
                    {filled ? skillLevel : null}
                  </div>
                );
              }),
            ])}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function LiveGamePanel({ settings: _settings, patch }: Props) {
  const [data, setData] = useState<LiveData | null>(null);
  const [inGame, setInGame] = useState(false);
  const [recs, setRecs] = useState<UrbanChampionRecommendations | null>(null);
  const [archetype, setArchetype] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [priorsVersion, setPriorsVersion] = useState(getRolePriorsVersion);
  const fetchGen = useRef(0);
  const consumableGoldRef = useRef(new Map<string, ConsumableGoldTrack>());
  const purchaseRef = useRef(new BuildPurchaseTracker());
  const [purchaseOrder, setPurchaseOrder] = useState<number[]>([]);

  useEffect(
    () => subscribeRolePriors(() => setPriorsVersion(getRolePriorsVersion())),
    [],
  );

  const lastGameTimeRef = useRef(0);

  useEffect(() => {
    if (!inGame) {
      consumableGoldRef.current.clear();
      purchaseRef.current.clear();
      setPurchaseOrder([]);
      lastGameTimeRef.current = 0;
      clearLiveRecsCache();
    }
  }, [inGame]);

  useEffect(() => {
    const t = data?.gameData?.gameTime ?? 0;
    // New match while live socket stayed up (time jumped back near start).
    if (t < 45 && lastGameTimeRef.current > 90) {
      consumableGoldRef.current.clear();
      purchaseRef.current.clear();
      setPurchaseOrder([]);
    }
    lastGameTimeRef.current = t;
    purchaseRef.current.noteGameTime(t);
  }, [data?.gameData?.gameTime]);

  useEffect(() => {
    api.liveSnapshot().then((snap) => {
      setInGame(Boolean(snap.inGame));
      if (snap.data) setData(snap.data as LiveData);
    });

    const unsubs = [
      listen<LiveData>("live-update", (ev) => {
        setData(ev.payload);
        setInGame(true);
      }),
      listen<{ inGame?: boolean }>("live-status", (ev) => {
        if (ev.payload.inGame === false) {
          setInGame(false);
          setData(null);
        }
      }),
    ];
    return () => {
      unsubs.forEach((p) => p.then((u) => u()));
    };
  }, []);

  const me = useMemo(() => {
    if (!data?.activePlayer?.summonerName || !data.allPlayers) return null;
    return (
      data.allPlayers.find(
        (p) => p.summonerName === data.activePlayer?.summonerName,
      ) ?? null
    );
  }, [data]);

  const championId = useMemo(() => {
    if (!me) return null;
    return (
      championIdFromName(me.championName) ??
      championIdFromName(me.rawChampionName)
    );
  }, [me]);

  const apiRole = useMemo(() => liveApiRole(me), [me]);
  const apiPatch =
    patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());
  const lastLiveChampRef = useRef<number>(0);
  useEffect(() => {
    const id = championId ?? 0;
    if (id !== lastLiveChampRef.current) {
      lastLiveChampRef.current = id;
      setArchetype(null);
    }
  }, [championId]);

  const lanes = useMemo((): LiveLane[] => {
    const players = data?.allPlayers ?? [];
    const myTeamId = me?.team;
    const allyRaw = myTeamId
      ? players.filter((p) => p.team === myTeamId)
      : [];
    const enemyRaw = myTeamId
      ? players.filter((p) => p.team && p.team !== myTeamId)
      : [];

    const tracks = consumableGoldRef.current;
    let allies = allyRaw.map((p, i) => mapLivePlayer(p, i, false, tracks));
    let enemies = enemyRaw.map((p, i) =>
      mapLivePlayer(p, i + 100, true, tracks),
    );

    const picks: EnemyPick[] = enemies
      .filter((e) => e.player.champId > 0)
      .map((e) => ({
        cellId: e.player.cellId,
        championId: e.player.champId,
        lockedApiRole: parseLockedApiRole(e.player.role),
      }));
    if (picks.some((p) => !p.lockedApiRole)) {
      const assigned = assignEnemyRoles(picks);
      enemies = enemies.map((e) => {
        if (e.player.role) return e;
        const apiR = assigned.get(e.player.cellId);
        if (!apiR) return e;
        const role = apiRoleToUiRole(apiR);
        return {
          ...e,
          player: {
            ...e.player,
            role,
            roleIcon: ROLE_ICONS_ENEMY[role] ?? null,
            roleGuessed: true,
          },
        };
      });
    }

    allies = allies.map((a, index) => {
      if (
        a.player.role &&
        (LANE_ORDER as readonly string[]).includes(a.player.role)
      ) {
        return a;
      }
      const soft = LANE_ORDER[index] ?? "TOP";
      return {
        ...a,
        player: {
          ...a.player,
          role: soft,
          roleIcon: a.player.roleIcon ?? ROLE_ICONS[soft] ?? null,
          roleGuessed: !a.player.role,
        },
      };
    });

    const rows: LiveLane[] = LANE_ORDER.map((role, index) => ({
      role,
      ally: emptyPlayer(role, false, index),
      enemy: emptyPlayer(role, true, index),
      allyEco: emptyEco(),
      enemyEco: emptyEco(),
    }));

    const takenAlly = new Set<string>();
    const takenEnemy = new Set<string>();

    for (const row of rows) {
      const allyMatch =
        allies.find(
          (p) => p.player.role === row.role && !takenAlly.has(p.player.key),
        ) ?? null;
      if (allyMatch) {
        takenAlly.add(allyMatch.player.key);
        row.ally = allyMatch.player;
        row.allyEco = allyMatch.eco;
      }
      const enemyMatch =
        enemies.find(
          (p) => p.player.role === row.role && !takenEnemy.has(p.player.key),
        ) ?? null;
      if (enemyMatch) {
        takenEnemy.add(enemyMatch.player.key);
        row.enemy = enemyMatch.player;
        row.enemyEco = enemyMatch.eco;
      }
    }

    const allyLeftovers = allies.filter((a) => !takenAlly.has(a.player.key));
    let ai = 0;
    for (const row of rows) {
      if (row.ally.champId > 0 || ai >= allyLeftovers.length) continue;
      const a = allyLeftovers[ai++]!;
      takenAlly.add(a.player.key);
      row.ally = {
        ...a.player,
        role: row.role,
        roleIcon: ROLE_ICONS[row.role] ?? null,
        roleGuessed: true,
      };
      row.allyEco = a.eco;
    }

    const enemyLeftovers = enemies.filter(
      (e) => !takenEnemy.has(e.player.key),
    );
    let ei = 0;
    for (const row of rows) {
      if (row.enemy.champId > 0 || ei >= enemyLeftovers.length) continue;
      const e = enemyLeftovers[ei++]!;
      takenEnemy.add(e.player.key);
      row.enemy = {
        ...e.player,
        role: row.role,
        roleIcon: ROLE_ICONS_ENEMY[row.role] ?? null,
        roleGuessed: true,
      };
      row.enemyEco = e.eco;
    }

    return rows;
  }, [data?.allPlayers, me?.team, priorsVersion]);

  useEffect(() => {
    if (!championId || championId <= 0 || !apiRole || !apiPatch) {
      setRecs(null);
      setArchetype(null);
      setLoadError(null);
      clearLiveRecsCache();
      return;
    }

    const baseUrl = URBAN_API_BASE_URL;

    const cacheKey = liveRecsCacheKey(
      championId,
      apiRole,
      apiPatch,
      baseUrl,
      archetype ?? "",
    );
    const gen = ++fetchGen.current;
    const handle = window.setTimeout(() => {
      urbanChampionRecommendations(baseUrl, {
        championId,
        patch: apiPatch,
        role: apiRole,
        tier: "EMERALD_PLUS",
        limit: 3,
        ...(archetype ? { archetype } : {}),
      })
        .then((payload) => {
          if (fetchGen.current !== gen) return;
          setRecs(payload);
          setLiveRecsCache(cacheKey, payload);
          setLoadError(null);
        })
        .catch((e) => {
          if (fetchGen.current !== gen) return;
          setRecs(null);
          setLiveRecsCache(cacheKey, null);
          setLoadError(String(e));
        });
    }, 180);

    return () => window.clearTimeout(handle);
  }, [championId, apiRole, apiPatch, archetype]);

  const buildBag = useMemo(() => {
    if (!me) return [];
    const activeBound = Number(data?.activePlayer?.roleBoundItem ?? 0);
    const player =
      activeBound > 0 && !me.roleBoundItem
        ? { ...me, roleBoundItem: activeBound }
        : me;
    return buildInventoryItemIds(player);
  }, [me, data?.activePlayer?.roleBoundItem]);

  useEffect(() => {
    const next = purchaseRef.current.noteInventory(buildBag);
    setPurchaseOrder((prev) =>
      prev.length === next.length && prev.every((id, i) => id === next[i])
        ? prev
        : next,
    );
  }, [buildBag]);

  const buildSteps = useMemo(
    () => (recs ? resolveBuildPlan(recs, purchaseOrder).steps : []),
    [recs, purchaseOrder],
  );
  const skillPath = useMemo(
    () => (recs ? assembleSkillPath(recs) : null),
    [recs],
  );

  const allyChampIds = useMemo(
    () => lanes.map((l) => l.ally.champId).filter((id) => id > 0),
    [lanes],
  );
  const enemyChampIds = useMemo(
    () => lanes.map((l) => l.enemy.champId).filter((id) => id > 0),
    [lanes],
  );

  if (!inGame || !data) {
    return (
      <div className="champ-select">
        <p className="muted">
          Waiting for Live Client Data on <code>127.0.0.1:2999</code>…
        </p>
      </div>
    );
  }

  return (
    <div className="champ-select live-game">
      <div className="champ-select-topbar">
        <div className="champ-select-topbar-heading">
          <h3>My team</h3>
        </div>
        <div className="champ-select-timer">
          {formatTime(data.gameData?.gameTime)}
        </div>
        <div className="champ-select-topbar-heading is-enemy">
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
        {lanes.map((lane) => (
          <div key={lane.role} className="champ-select-lane is-live">
            <TeamPlayerCell player={lane.ally} />
            <LaneEconomyBar
              allyGold={lane.allyEco.gold}
              enemyGold={lane.enemyEco.gold}
              allyCs={lane.allyEco.cs}
              enemyCs={lane.enemyEco.cs}
            />
            <TeamPlayerCell player={lane.enemy} mirror />
          </div>
        ))}
      </div>

      <div className="champ-select-runes live-build-suggest">
        {!championId || championId <= 0 ? (
          <p className="muted champ-select-builds-empty">
            Waiting for champion…
          </p>
        ) : loadError ? (
          <p className="error">{loadError}</p>
        ) : !recs ? (
          <p className="muted">Loading recommendations…</p>
        ) : (
          <div
            className={`loadout-groups${
              shouldShowArchetypeTabs(recs.archetypes) ? " has-build" : ""
            }`}
          >
            {shouldShowArchetypeTabs(recs.archetypes) ? (
              <div className="loadout-group is-build">
                <p className="loadout-group-label">Build</p>
                <ArchetypeTabs
                  archetypes={recs.archetypes!}
                  activeKey={recs.archetype}
                  onSelect={setArchetype}
                />
              </div>
            ) : null}
            <div className="loadout-stack">
              <div className="loadout-group is-items">
                <p className="loadout-group-label">Items</p>
                {buildSteps.length === 0 ? (
                  <p className="muted">No build data yet.</p>
                ) : (
                  <BuildStepsView steps={buildSteps} />
                )}
                {(() => {
                  const enemyIds = lanes
                    .map((l) => l.enemy.champId ?? 0)
                    .filter((id) => id > 0);
                  const split = teamAdApProfile(enemyIds);
                  const profile: UrbanAdaptiveProfile | null =
                    split && split.ad >= 0.65
                      ? "heavy_ad"
                      : split && split.ap >= 0.6
                        ? "heavy_ap"
                        : null;
                  const topBoot = profile ? recs.adaptiveBoots?.[profile]?.[0] : null;
                  const bootId = topBoot
                    ? Number(topBoot.meta?.itemId ?? topBoot.key.split(":")[1])
                    : 0;
                  if (!profile || !topBoot || !Number.isFinite(bootId) || bootId <= 0) {
                    return null;
                  }
                  const isHeavyAd = profile === "heavy_ad";
                  const wrPct = Math.round(topBoot.winRate * 1000) / 10;
                  return (
                    <div
                      className="muted"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        marginTop: 6,
                        fontSize: "0.82em",
                      }}
                    >
                      <span>
                        Enemy Heavy{" "}
                        <span
                          className={isHeavyAd ? "dmg-ad-text" : "dmg-ap-text"}
                          style={{ fontWeight: 600 }}
                        >
                          {isHeavyAd ? "AD" : "AP"}
                        </span>
                        :
                      </span>
                      <ItemIcon itemId={bootId} size={22} />
                      <strong>{wrPct}% WR</strong>
                    </div>
                  );
                })()}
              </div>
              <div className="loadout-group is-skills">
                <p className="loadout-group-label">Skills</p>
                {!skillPath ||
                (skillPath.slots.length === 0 && !skillPath.priority) ? (
                  <p className="muted">No skill order data yet.</p>
                ) : (
                  <SkillOrderView
                    path={skillPath}
                    championId={championId}
                    level={Number(data.activePlayer?.level) || 0}
                  />
                )}
              </div>
            </div>
          </div>
        )}

        {recs?.fallbackRole ? (
          <p className="muted build-suggest-note">
            Showing primary role fallback ({recs.fallbackRole}).
          </p>
        ) : null}
      </div>
    </div>
  );
}
