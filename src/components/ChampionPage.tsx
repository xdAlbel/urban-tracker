import { ChevronRight, RefreshCw } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import {
  assembleSkillPath,
  resolveBuildPlan,
  starterDisplayStacks,
  type AssembledSkillPath,
  type BuildStep,
} from "../lib/buildSuggest";
import {
  abilityIconUrl,
  abilityTip,
  championDisplayNameFromId,
  championIconUrl,
  championNameFromId,
  championSplashUrl,
  getDdragonVersion,
  getRuneStyle,
  getRuneStyles,
  itemTip,
  loadChampionAbilities,
  roleQuestIconUrl,
  roleQuestTip,
  runeTip,
  spellTip,
  STAT_SHARD_ROWS,
} from "../lib/ddragon";
import { patchMajorMinor } from "../lib/patch";
import { API_ROLES, apiRoleToUiRole } from "../lib/roleGuess";
import {
  dedupeSummonerStats,
  orderSpellsForFlashSlot,
  type FlashSlot,
} from "../lib/summonerSpells";
import type { AppSettings } from "../lib/types";
import {
  mostUsedStat,
  urbanChampionCounters,
  urbanChampionRecommendations,
  urbanChampionSynergies,
  urbanChampionWinRate,
  type UrbanChampionRecommendations,
  type UrbanChampionWinRate,
  type UrbanCounterEntry,
  type UrbanDurationCurvePoint,
  type UrbanRankedStat,
  type UrbanRoleWinRate,
  type UrbanSynergyEntry,
} from "../lib/urbanApi";
import { GameTooltip } from "./GameTooltip";
import { ItemIcon } from "./ItemIcon";
import { RuneIcon } from "./RuneIcon";
import { ROLE_ICONS, SpellIcon } from "./TeamPlayerCell";

type Props = {
  championId: number;
  settings: AppSettings;
  patch: string | null;
  onOpenChampion?: (championId: number) => void;
};

type PageTab = "overview" | "matchups" | "trends";

const ABILITY_SLOTS = ["P", "Q", "W", "E", "R"] as const;
const SKILL_ROWS = ["Q", "W", "E", "R"] as const;
const ICON_SIZE = 38;
const STYLE_SIZE = 32;
const SECONDARY_SIZE = 32;

const BUCKET_LABELS: Record<UrbanDurationCurvePoint["bucket"], string> = {
  "0_25": "0–25m",
  "25_30": "25–30m",
  "30_35": "30–35m",
  "35_plus": "35m+",
};

function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${Math.round(n * 1000) / 10}%`;
}

function formatMsMinSec(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "";
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatSigned(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}

function wrTone(wr: number | null | undefined): "pos" | "neg" | "" {
  if (wr == null || !Number.isFinite(wr)) return "";
  if (wr >= 0.51) return "pos";
  if (wr <= 0.49) return "neg";
  return "";
}

function adaptiveItemId(stat: UrbanRankedStat): number {
  const fromMeta = Number(stat.meta?.itemId);
  if (Number.isFinite(fromMeta) && fromMeta > 0) return fromMeta;
  const part = Number(stat.key.split(":")[1]);
  return Number.isFinite(part) && part > 0 ? part : 0;
}

function AbilityIcon({
  championId,
  slot,
  size = 38,
}: {
  championId: number;
  slot: (typeof ABILITY_SLOTS)[number];
  size?: number;
}) {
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

  const src = ready ? abilityIconUrl(championId, slot) : "";
  const tip = ready ? abilityTip(championId, slot) : null;
  const mark = (
    <span className="champ-page-ability">
      {src ? (
        <img src={src} alt={slot} width={size} height={size} draggable={false} />
      ) : (
        <span
          className="skill-ability-fallback"
          style={{ width: size, height: size }}
          aria-hidden
        />
      )}
      <span className="champ-page-ability-key">{slot}</span>
    </span>
  );
  return tip ? <GameTooltip content={tip}>{mark}</GameTooltip> : mark;
}

function FullRunePage({ stat }: { stat: UrbanRankedStat }) {
  const perks = (stat.meta?.perks ?? []).filter((id) => id > 0);
  const primaryStyleId = Number(stat.meta?.primaryStyle) || 0;
  const secondaryStyleId = Number(stat.meta?.subStyle) || 0;
  const selected = new Set(perks);
  const selectedShards = (stat.meta?.statPerks ?? []).filter((id) => id > 0);

  const primary = getRuneStyle(primaryStyleId);
  const secondary = getRuneStyle(secondaryStyleId);
  const otherStyles = getRuneStyles().filter((s) => s.id !== primaryStyleId);

  return (
    <div className="champ-page-runes-full">
      <div className="champ-page-rune-col is-primary">
        {(primary?.slots ?? []).map((slot, slotIdx) => (
          <div key={`p-${slotIdx}`} className="champ-page-rune-row">
            {slot.runes.map((r) => (
              <RuneIcon
                key={r.id}
                perkId={r.id}
                size={ICON_SIZE}
                active={selected.has(r.id)}
              />
            ))}
          </div>
        ))}
      </div>

      <div className="champ-page-rune-col is-secondary">
        <div className="champ-page-rune-row is-styles">
          {otherStyles.map((s) => (
            <RuneIcon
              key={s.id}
              perkId={s.id}
              size={STYLE_SIZE}
              active={s.id === secondaryStyleId}
            />
          ))}
        </div>
        {(secondary?.slots ?? []).slice(1).map((slot, slotIdx) => (
          <div key={`s-${slotIdx}`} className="champ-page-rune-row">
            {slot.runes.map((r) => (
              <RuneIcon
                key={r.id}
                perkId={r.id}
                size={SECONDARY_SIZE}
                active={selected.has(r.id)}
              />
            ))}
          </div>
        ))}
      </div>

      <div className="champ-page-rune-col is-shards">
        {STAT_SHARD_ROWS.map((row, rowIdx) => {
          const picked = selectedShards[rowIdx] ?? 0;
          return (
            <div key={`sh-${rowIdx}`} className="champ-page-rune-row is-shards">
              {row.map((id) => (
                <RuneIcon
                  key={`${rowIdx}-${id}`}
                  perkId={id}
                  size={26}
                  active={picked === id}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PrimaryBuildRow({ steps }: { steps: BuildStep[] }) {
  if (steps.length === 0) {
    return <p className="muted">No build data yet.</p>;
  }
  return (
    <div className="champ-build-track">
      {steps.map((step, stepIdx) => {
        const primary =
          step.options.find((o) => o.recommended) ?? step.options[0];
        if (!primary) return null;
        const stacks =
          step.starterPotionCount != null
            ? starterDisplayStacks(primary.itemIds, step.starterPotionCount)
            : primary.itemIds.map((id) => ({ id, count: 1 }));
        const wrPct = Math.round((primary.winRate || 0) * 100);
        const itemName = itemTip(primary.itemIds[0])?.title ?? "";
        return (
          <Fragment key={step.id}>
            {stepIdx > 0 ? (
              <span className="champ-page-build-arrow" aria-hidden>
                ›
              </span>
            ) : null}
            <div className="champ-build-node">
              <span className="champ-build-step-label muted">{step.label}</span>
              <div className="build-step-option-icons">
                {stacks.map(({ id, count }) => (
                  <ItemIcon
                    key={`${id}-${count}`}
                    itemId={id}
                    size={42}
                    count={count}
                  />
                ))}
              </div>
              {itemName ? (
                <span className="champ-page-build-name" title={itemName}>
                  {itemName}
                </span>
              ) : null}
              <span
                className={`champ-build-wr${wrPct >= 52 ? " is-strong" : " muted"}`}
              >
                {wrPct}%
              </span>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

function SkillRowLabel({
  championId,
  slot,
}: {
  championId: number;
  slot: (typeof SKILL_ROWS)[number];
}) {
  const tip = abilityTip(championId, slot);
  return (
    <div className="skill-order-row-icon">
      <AbilityIcon championId={championId} slot={slot} size={32} />
      <span className="skill-order-ability-name">{tip?.title || slot}</span>
    </div>
  );
}

function SkillOrderMatrixCard({
  path,
  championId,
}: {
  path: AssembledSkillPath | null;
  championId: number;
}) {
  const slots = path?.slots ?? [];
  if (slots.length === 0) return null;
  return (
    <div className="champ-page-card is-skill-order">
      <div className="champ-page-card-head">
        <span className="champ-page-section-title">Skill Order</span>
        {path && path.games > 0 ? (
          <span className="champ-page-card-stat muted">
            <strong>{pct(path.winRate)}</strong> WR |{" "}
            {Math.round(path.games).toLocaleString()} games
          </span>
        ) : null}
      </div>
      <div className="champ-page-skill-order">
        <div className="skill-order-scroll">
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
              />,
              ...slots.map((slot, col) => (
                <div
                  key={`${row}-${col}`}
                  className={`skill-order-cell${slot === row ? " is-filled" : ""}`}
                >
                  {slot === row ? col + 1 : null}
                </div>
              )),
            ])}
          </div>
        </div>
      </div>
    </div>
  );
}

function MatchupRow({
  championId,
  subtitle,
  roleIcon,
  winRate,
  games,
  rightTag,
  rightTone,
  wrClass,
  tooltip,
  onClick,
}: {
  championId: number;
  subtitle?: string;
  roleIcon?: string;
  winRate: number;
  games: number;
  rightTag?: string | null;
  rightTone?: "pos" | "neg" | "";
  wrClass: "pos" | "neg" | "accent" | "";
  tooltip?: { title: string; body: string } | null;
  onClick?: () => void;
}) {
  const name = championDisplayNameFromId(championId) ?? String(championId);
  const icon = championIconUrl(championId);
  const row = (
    <button type="button" className="champ-list-row" onClick={onClick}>
      {icon ? (
        <img
          src={icon}
          alt={name}
          width={30}
          height={30}
          className="champ-list-icon"
        />
      ) : (
        <span className="champ-list-icon placeholder" />
      )}
      <div className="champ-list-name">
        <span className="champ-list-name-line">
          <strong>{name}</strong>
          {roleIcon ? (
            <img
              src={roleIcon}
              alt=""
              width={15}
              height={15}
              className="champ-list-role-icon"
            />
          ) : null}
        </span>
        {subtitle ? <span className="muted">{subtitle}</span> : null}
      </div>
      <div className="champ-list-metrics">
        {rightTag ? (
          <span
            className={`champ-list-tag${rightTone ? ` is-${rightTone}` : ""}`}
          >
            {rightTag}
          </span>
        ) : null}
        <span className={`champ-list-wr${wrClass ? ` is-${wrClass}` : ""}`}>
          {pct(winRate)}
        </span>
        <span className="champ-list-games muted">
          {games.toLocaleString()}
        </span>
      </div>
    </button>
  );
  return tooltip ? (
    <GameTooltip content={tooltip} className="champ-list-tip">
      {row}
    </GameTooltip>
  ) : (
    row
  );
}

function DurationBarChart({ curve }: { curve: UrbanDurationCurvePoint[] }) {
  if (curve.length === 0) return null;
  return (
    <div className="champ-page-card">
      <div className="champ-page-card-head">
        <span className="champ-page-section-title">
          Win Rate by Game Length
        </span>
      </div>
      <div className="champ-curve-list">
        {curve.map((pt) => {
          const wrPct = Math.round(pt.winRate * 1000) / 10;
          // Map 38%..62% into 0..100% bar width for clear visual differentiation.
          const clamped = Math.max(38, Math.min(62, wrPct));
          const fillPct = ((clamped - 38) / 24) * 100;
          const tone = wrTone(pt.winRate);
          return (
            <div key={pt.bucket} className="champ-curve-row">
              <span className="champ-curve-label">
                {BUCKET_LABELS[pt.bucket]}
              </span>
              <div className="champ-curve-track">
                <div className="champ-curve-midline" aria-hidden />
                <div
                  className={`champ-curve-fill${tone ? ` is-${tone}` : ""}`}
                  style={{ width: `${fillPct}%` }}
                />
              </div>
              <span className={`champ-curve-wr${tone ? ` is-${tone}` : ""}`}>
                {wrPct}%
              </span>
              <span className="champ-curve-games muted">
                {pt.games.toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type LoadoutBlock = {
  key: string;
  label: string;
  recommended: boolean;
  recs: UrbanChampionRecommendations | null;
};

export function ChampionPage({
  championId,
  settings,
  patch,
  onOpenChampion,
}: Props) {
  const ddragonId = championNameFromId(championId);
  const displayName =
    championDisplayNameFromId(championId) ?? ddragonId ?? String(championId);
  const splashUrl = ddragonId ? championSplashUrl(ddragonId, 0) : null;
  const iconUrl = championIconUrl(championId);
  const apiPatch =
    patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());

  const [winRate, setWinRate] = useState<UrbanChampionWinRate | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [pageTab, setPageTab] = useState<PageTab>("overview");
  const [loadouts, setLoadouts] = useState<LoadoutBlock[]>([]);
  const [counters, setCounters] = useState<UrbanCounterEntry[]>([]);
  const [strongAgainst, setStrongAgainst] = useState<UrbanCounterEntry[]>([]);
  const [synergies, setSynergies] = useState<UrbanSynergyEntry[]>([]);
  const [activeBuildKey, setActiveBuildKey] = useState<string | null>(null);
  const [pinnedRecs, setPinnedRecs] =
    useState<UrbanChampionRecommendations | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tabLoading, setTabLoading] = useState(false);

  useEffect(() => {
    void loadChampionAbilities(championId);
  }, [championId]);

  useEffect(() => {
    setRole(null);
    setWinRate(null);
    setPageTab("overview");
    setLoadouts([]);
    setCounters([]);
    setStrongAgainst([]);
    setSynergies([]);
    setActiveBuildKey(null);
    setPinnedRecs(null);
  }, [championId]);

  useEffect(() => {
    const baseUrl = URBAN_API_BASE_URL;
    if (!baseUrl || !apiPatch || championId <= 0) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    urbanChampionWinRate(baseUrl, {
      championId,
      patch: apiPatch,
      tier: "EMERALD_PLUS",
    })
      .then((data) => {
        if (cancelled) return;
        setWinRate(data);
        setRole((prev) => {
          if (prev && data.roles.some((r) => r.role === prev)) return prev;
          return data.roles[0]?.role ?? null;
        });
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [championId, apiPatch]);

  useEffect(() => {
    const baseUrl = URBAN_API_BASE_URL;
    if (!baseUrl || !apiPatch || !role || championId <= 0) {
      setLoadouts([]);
      setCounters([]);
      setStrongAgainst([]);
      setSynergies([]);
      setActiveBuildKey(null);
      setPinnedRecs(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setLoadouts([]);
    setActiveBuildKey(null);
    setPinnedRecs(null);

    void urbanChampionRecommendations(baseUrl, {
      championId,
      patch: apiPatch,
      role,
      tier: "EMERALD_PLUS",
      limit: 3,
    })
      .then((first) => {
        if (cancelled) return;
        const archetypes =
          first.archetypes && first.archetypes.length > 0
            ? first.archetypes
            : [
                {
                  key: first.archetype || "standard",
                  label: "Standard",
                  games: 0,
                  wins: 0,
                  winRate: 0,
                },
              ];
        const defaultKey = first.archetype || archetypes[0]?.key || "standard";
        setLoadouts(
          archetypes.map((a, i) => ({
            key: a.key,
            label: a.label,
            recommended: i === 0,
            recs: a.key === defaultKey ? first : null,
          })),
        );
        setActiveBuildKey(defaultKey);
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadouts([]);
        setLoadError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    void urbanChampionCounters(baseUrl, {
      championId,
      patch: apiPatch,
      role,
      tier: "EMERALD_PLUS",
      limit: 8,
    })
      .then((res) => {
        if (!cancelled) {
          setCounters(res.counters ?? []);
          setStrongAgainst(res.strongAgainst ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCounters([]);
          setStrongAgainst([]);
        }
      });

    void urbanChampionSynergies(baseUrl, {
      championId,
      patch: apiPatch,
      role,
      tier: "EMERALD_PLUS",
      limit: 6,
    })
      .then((res) => {
        if (!cancelled) {
          setSynergies(res.synergies ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSynergies([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [championId, apiPatch, role]);

  useEffect(() => {
    const baseUrl = URBAN_API_BASE_URL;
    if (!baseUrl || !apiPatch || !role || !activeBuildKey) return;
    const block = loadouts.find((l) => l.key === activeBuildKey);
    if (!block || block.recs) return;

    let cancelled = false;
    setTabLoading(true);
    void urbanChampionRecommendations(baseUrl, {
      championId,
      patch: apiPatch,
      role,
      tier: "EMERALD_PLUS",
      limit: 3,
      archetype: activeBuildKey,
    })
      .then((recs) => {
        if (cancelled) return;
        setLoadouts((prev) =>
          prev.map((l) => (l.key === activeBuildKey ? { ...l, recs } : l)),
        );
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadError(String(e));
      })
      .finally(() => {
        if (!cancelled) setTabLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBuildKey, championId, apiPatch, role]);

  const activeLoadout =
    loadouts.find((l) => l.key === activeBuildKey) ?? loadouts[0] ?? null;

  useEffect(() => {
    if (activeLoadout?.recs) setPinnedRecs(activeLoadout.recs);
  }, [activeLoadout?.recs]);

  const displayRecs = activeLoadout?.recs ?? pinnedRecs;
  const waitingOnTab = Boolean(tabLoading && activeLoadout && !activeLoadout.recs);

  const selectedRoleStats: UrbanRoleWinRate | null = useMemo(() => {
    if (!winRate || !role) return null;
    return winRate.roles.find((r) => r.role === role) ?? null;
  }, [winRate, role]);

  const rolesInLaneOrder = useMemo(() => {
    if (!winRate?.roles.length) return [];
    const rank = new Map(API_ROLES.map((r, i) => [r, i]));
    return [...winRate.roles].sort(
      (a, b) =>
        (rank.get(a.role as (typeof API_ROLES)[number]) ?? 99) -
        (rank.get(b.role as (typeof API_ROLES)[number]) ?? 99),
    );
  }, [winRate]);

  const skillRecs =
    (loadouts.find((l) => l.recommended)?.recs ??
      loadouts.find((l) => l.recs)?.recs) ??
    null;
  const skillPath = useMemo(
    () => (skillRecs ? assembleSkillPath(skillRecs) : null),
    [skillRecs],
  );
  const buildSteps = useMemo(
    () => (displayRecs ? resolveBuildPlan(displayRecs, [], 1).steps : []),
    [displayRecs],
  );

  const flashSlot: FlashSlot = settings.preferredFlashSlot === "D" ? "D" : "F";
  const topRune = displayRecs ? mostUsedStat(displayRecs.runes) : undefined;
  const topSpell = displayRecs
    ? mostUsedStat(dedupeSummonerStats(displayRecs.summoners ?? []))
    : undefined;
  const spells = topSpell
    ? orderSpellsForFlashSlot(topSpell.meta?.spells ?? [], flashSlot)
    : [];

  const priorityLetters = (skillPath?.priority ?? "")
    .split(">")
    .map((s) => s.trim())
    .filter(Boolean);

  const uiRole = role ? apiRoleToUiRole(role) : "";
  const questSrc = uiRole ? roleQuestIconUrl(uiRole, true) : "";
  const questTip = uiRole ? roleQuestTip(uiRole, false) : null;

  const adBoot = displayRecs?.adaptiveBoots?.heavy_ad?.[0] ?? null;
  const apBoot = displayRecs?.adaptiveBoots?.heavy_ap?.[0] ?? null;
  const adSit = displayRecs?.adaptiveSituational?.heavy_ad ?? [];
  const apSit = displayRecs?.adaptiveSituational?.heavy_ap ?? [];
  const firstItems = displayRecs?.firstItems ?? [];
  const keystones = displayRecs?.keystones ?? [];
  const durationCurve = selectedRoleStats?.durationCurve ?? [];

  const hasTrends =
    durationCurve.length > 0 ||
    firstItems.length > 0 ||
    keystones.length > 0 ||
    Boolean(adBoot || apBoot || adSit.length || apSit.length);

  const hasMatchups =
    counters.length > 0 || strongAgainst.length > 0 || synergies.length > 0;

  const baselines = selectedRoleStats?.baselines ?? null;
  const overallWrTone = wrTone(selectedRoleStats?.winRate);

  return (
    <div className="champ-page">
      {/* HERO BANNER */}
      <section className={`profile-header${splashUrl ? " has-splash" : ""}`}>
        {splashUrl ? (
          <div
            className="profile-header-splash"
            style={{ backgroundImage: `url(${splashUrl})` }}
            aria-hidden
          />
        ) : null}
        <div className="profile-header-fade" aria-hidden />
        <div className="profile-header-content champ-page-header-content">
          <div className="profile-avatar-wrap">
            {iconUrl ? (
              <img className="profile-header-avatar" src={iconUrl} alt="" />
            ) : (
              <div className="profile-header-avatar placeholder" />
            )}
          </div>
          <div className="profile-header-meta champ-page-header-meta">
            <div className="champ-hero-title-row">
              <span className="profile-game-name">{displayName}</span>
              {rolesInLaneOrder.length > 0 ? (
                <div
                  className="champ-page-roles"
                  role="tablist"
                  aria-label="Roles"
                >
                  {rolesInLaneOrder.map((r) => {
                    const ui = apiRoleToUiRole(r.role);
                    const icon = ROLE_ICONS[ui];
                    const active = role === r.role;
                    const tip = {
                      title: ui,
                      body: `${pct(r.winRate)} WR | ${pct(r.share)} role share | ${r.games.toLocaleString()} games`,
                    };
                    return (
                      <GameTooltip key={r.role} content={tip}>
                        <button
                          type="button"
                          role="tab"
                          aria-label={ui}
                          aria-selected={active}
                          className={`champ-page-role-btn${active ? " is-active" : ""}`}
                          onClick={() => setRole(r.role)}
                        >
                          {icon ? (
                            <img src={icon} alt="" width={20} height={20} />
                          ) : (
                            <span>{ui[0]}</span>
                          )}
                        </button>
                      </GameTooltip>
                    );
                  })}
                </div>
              ) : null}
              {apiPatch ? (
                <span className="champ-hero-patch muted">
                  Patch {apiPatch}
                </span>
              ) : null}
            </div>

            <div className="champ-page-abilities" aria-label="Abilities">
              <AbilityIcon championId={championId} slot="P" />
              <span className="champ-page-ability-sep" aria-hidden />
              <AbilityIcon championId={championId} slot="Q" />
              <AbilityIcon championId={championId} slot="W" />
              <AbilityIcon championId={championId} slot="E" />
              <AbilityIcon championId={championId} slot="R" />
            </div>
          </div>
        </div>
      </section>

      <div className="champ-page-body">
        {/* KPI SUMMARY STRIP */}
        {selectedRoleStats ? (
          <div className="champ-kpi-strip">
            <div className="champ-kpi-card">
              <span className="champ-kpi-label">Win Rate</span>
              <strong
                className={`champ-kpi-value${overallWrTone ? ` is-${overallWrTone}` : ""}`}
              >
                {pct(selectedRoleStats.winRate)}
              </strong>
              <span className="champ-kpi-sub muted">
                {selectedRoleStats.games.toLocaleString()} games
              </span>
            </div>

            <div className="champ-kpi-card">
              <span className="champ-kpi-label">Presence</span>
              <strong className="champ-kpi-value">
                {selectedRoleStats.pickRate != null
                  ? pct(selectedRoleStats.pickRate)
                  : pct(selectedRoleStats.share)}
              </strong>
              <span className="champ-kpi-sub muted">
                {selectedRoleStats.pickRate != null ? "Pick" : "Role share"}
                {winRate?.banRate != null
                  ? ` | ${pct(winRate.banRate)} Ban`
                  : ""}
              </span>
            </div>

            {baselines ? (
              <>
                <div className="champ-kpi-card">
                  <span className="champ-kpi-label">Avg KDA</span>
                  <strong className="champ-kpi-value">
                    {baselines.avgKills} / {baselines.avgDeaths} /{" "}
                    {baselines.avgAssists}
                  </strong>
                  <span className="champ-kpi-sub muted">
                    {baselines.avgKda} KDA |{" "}
                    {Math.round(baselines.firstBloodRate * 100)}% FB
                  </span>
                </div>

                <div className="champ-kpi-card">
                  <span className="champ-kpi-label">Farm &amp; Damage</span>
                  <strong className="champ-kpi-value">
                    {baselines.avgCsPerMin}{" "}
                    <span className="champ-kpi-unit">CS/m</span>
                  </strong>
                  <span className="champ-kpi-sub muted">
                    {baselines.avgDamagePerMin.toLocaleString()} DPM |{" "}
                    {baselines.avgVisionPerMin} Vis/m
                  </span>
                </div>
              </>
            ) : null}
          </div>
        ) : null}

        {/* NAVIGATION + ARCHETYPE BAR */}
        <div className="champ-nav-bar">
          <nav
            className="profile-tabs champ-page-view-tabs"
            aria-label="Champion sections"
          >
            <button
              type="button"
              className={pageTab === "overview" ? "active" : ""}
              onClick={() => setPageTab("overview")}
            >
              Overview
            </button>
            {hasMatchups ? (
              <button
                type="button"
                className={pageTab === "matchups" ? "active" : ""}
                onClick={() => setPageTab("matchups")}
              >
                Matchups
              </button>
            ) : null}
            {hasTrends ? (
              <button
                type="button"
                className={pageTab === "trends" ? "active" : ""}
                onClick={() => setPageTab("trends")}
              >
                Trends
              </button>
            ) : null}
          </nav>

          {loadouts.length > 1 && pageTab !== "matchups" ? (
            <div className="champ-archetype-pills" role="tablist" aria-label="Build style">
              {loadouts.map((l) => {
                const isActive = activeLoadout?.key === l.key;
                return (
                  <button
                    key={l.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`champ-archetype-pill${isActive ? " is-active" : ""}`}
                    onClick={() => setActiveBuildKey(l.key)}
                  >
                    {l.label}
                    {isActive && waitingOnTab ? (
                      <RefreshCw
                        size={13}
                        strokeWidth={2}
                        aria-hidden
                        className="is-spinning"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {loadError ? <p className="error">{loadError}</p> : null}
        {loading && loadouts.length === 0 ? (
          <p className="muted">Loading recommendations…</p>
        ) : null}

        {/* OVERVIEW TAB */}
        {pageTab === "overview" && displayRecs ? (
          <div className="champ-tab-stack">
            {/* 1. ITEM BUILD */}
            <div className="champ-page-card is-build">
              <div className="champ-page-card-head">
                <span className="champ-page-section-title">Item Build</span>
                {adBoot || apBoot ? (
                  <div className="champ-adaptive-inline">
                    {adBoot && adaptiveItemId(adBoot) > 0 ? (
                      <span className="champ-adaptive-chip">
                        <span className="muted">
                          vs <span className="dmg-ad-text">AD</span>
                        </span>
                        <ItemIcon itemId={adaptiveItemId(adBoot)} size={22} />
                        <strong>{pct(adBoot.winRate)}</strong>
                      </span>
                    ) : null}
                    {apBoot && adaptiveItemId(apBoot) > 0 ? (
                      <span className="champ-adaptive-chip">
                        <span className="muted">
                          vs <span className="dmg-ap-text">AP</span>
                        </span>
                        <ItemIcon itemId={adaptiveItemId(apBoot)} size={22} />
                        <strong>{pct(apBoot.winRate)}</strong>
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <PrimaryBuildRow steps={buildSteps} />
            </div>

            {/* 2. RUNES + COMPACT SETUP COLUMN */}
            <div className="champ-core-grid">
              <div className="champ-page-card is-runes">
                <div className="champ-page-card-head">
                  <span className="champ-page-section-title">Runes</span>
                  {topRune ? (
                    <span className="champ-page-card-stat muted">
                      <strong>{pct(topRune.winRate)}</strong> WR |{" "}
                      {topRune.games.toLocaleString()} games
                    </span>
                  ) : null}
                </div>
                {topRune ? (
                  <FullRunePage stat={topRune} />
                ) : (
                  <p className="muted">No rune data yet.</p>
                )}
              </div>

              <div className="champ-page-card champ-setup-card">
                {/* Summoners */}
                <div className="champ-setup-block">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">Summoners</span>
                    {topSpell ? (
                      <span className="champ-page-card-stat muted">
                        <strong>{pct(topSpell.winRate)}</strong> WR
                      </span>
                    ) : null}
                  </div>
                  {spells.length >= 2 ? (
                    <div className="champ-page-spells-grid">
                      {spells.map((id, i) => {
                        const key = i === 0 ? "D" : "F";
                        const tip = spellTip(id);
                        return (
                          <div
                            key={`${id}-${i}`}
                            className="champ-page-spell-tile"
                          >
                            <SpellIcon spellId={id} size={36} />
                            <div className="champ-page-spell-meta">
                              <strong>{tip?.title || `Spell ${key}`}</strong>
                              <span className="muted">Key {key}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="muted">No summoner data yet.</p>
                  )}
                </div>

                {/* Skill Priority */}
                {priorityLetters.length > 0 ? (
                  <div className="champ-setup-block is-divided">
                    <div className="champ-page-card-head">
                      <span className="champ-page-section-title">
                        Skill Priority
                      </span>
                      {skillPath && skillPath.games > 0 ? (
                        <span className="champ-page-card-stat muted">
                          <strong>{pct(skillPath.winRate)}</strong> WR
                        </span>
                      ) : null}
                    </div>
                    <div className="champ-priority-inline">
                      {priorityLetters.map((letter, i) => (
                        <Fragment key={`${letter}-${i}`}>
                          {i > 0 ? (
                            <span className="skill-order-arrow" aria-hidden>
                              ›
                            </span>
                          ) : null}
                          <AbilityIcon
                            championId={championId}
                            slot={letter as "Q" | "W" | "E" | "R"}
                            size={34}
                          />
                        </Fragment>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Role Quest (compact) */}
                {questSrc ? (
                  <div className="champ-setup-block is-divided">
                    <div className="champ-quest-compact">
                      {questTip ? (
                        <GameTooltip content={questTip}>
                          <img
                            src={questSrc}
                            alt={`${uiRole} role quest`}
                            width={30}
                            height={30}
                            className="champ-page-quest-icon"
                          />
                        </GameTooltip>
                      ) : (
                        <img
                          src={questSrc}
                          alt={`${uiRole} role quest`}
                          width={30}
                          height={30}
                          className="champ-page-quest-icon"
                        />
                      )}
                      <div className="champ-quest-compact-copy">
                        <span className="champ-page-section-title">
                          Role Quest
                        </span>
                        <span className="champ-page-quest-title">
                          {questTip?.title || `${uiRole} Role Quest`}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            {/* 3. SKILL ORDER */}
            <SkillOrderMatrixCard path={skillPath} championId={championId} />

            {/* 4. COMPACT MATCHUPS & SYNERGIES SNAPSHOT */}
            {hasMatchups ? (
              <div className="champ-snapshot-grid">
                {counters.length > 0 ? (
                  <div className="champ-page-card">
                    <div className="champ-page-card-head">
                      <span className="champ-page-section-title">
                        Tough Matchups
                      </span>
                      <button
                        type="button"
                        className="champ-link-btn"
                        onClick={() => setPageTab("matchups")}
                      >
                        <span>All</span>
                        <ChevronRight size={16} strokeWidth={2.2} aria-hidden />
                      </button>
                    </div>
                    <div className="champ-list">
                      {counters.slice(0, 3).map((c) => (
                        <MatchupRow
                          key={c.enemyChampionId}
                          championId={c.enemyChampionId}
                          winRate={c.winRate}
                          games={c.games}
                          wrClass="neg"
                          tooltip={
                            c.gd14 != null
                              ? {
                                  title: "@ 14 min",
                                  body: `GD@14: ${formatSigned(c.gd14)} | CSD@14: ${c.csd14 != null ? formatSigned(c.csd14) : "—"} | XPD@14: ${c.xpd14 != null ? formatSigned(c.xpd14) : "—"}`,
                                }
                              : null
                          }
                          onClick={() => onOpenChampion?.(c.enemyChampionId)}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}

                {strongAgainst.length > 0 ? (
                  <div className="champ-page-card">
                    <div className="champ-page-card-head">
                      <span className="champ-page-section-title">
                        Strong Against
                      </span>
                      <button
                        type="button"
                        className="champ-link-btn"
                        onClick={() => setPageTab("matchups")}
                      >
                        <span>All</span>
                        <ChevronRight size={16} strokeWidth={2.2} aria-hidden />
                      </button>
                    </div>
                    <div className="champ-list">
                      {strongAgainst.slice(0, 3).map((c) => (
                        <MatchupRow
                          key={c.enemyChampionId}
                          championId={c.enemyChampionId}
                          winRate={c.winRate}
                          games={c.games}
                          wrClass="pos"
                          tooltip={
                            c.gd14 != null
                              ? {
                                  title: "@ 14 min",
                                  body: `GD@14: ${formatSigned(c.gd14)} | CSD@14: ${c.csd14 != null ? formatSigned(c.csd14) : "—"} | XPD@14: ${c.xpd14 != null ? formatSigned(c.xpd14) : "—"}`,
                                }
                              : null
                          }
                          onClick={() => onOpenChampion?.(c.enemyChampionId)}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}

                {synergies.length > 0 ? (
                  <div className="champ-page-card">
                    <div className="champ-page-card-head">
                      <span className="champ-page-section-title">
                        Best With
                      </span>
                      <button
                        type="button"
                        className="champ-link-btn"
                        onClick={() => setPageTab("matchups")}
                      >
                        <span>All</span>
                        <ChevronRight size={16} strokeWidth={2.2} aria-hidden />
                      </button>
                    </div>
                    <div className="champ-list">
                      {synergies.slice(0, 3).map((s) => {
                        const dPct =
                          s.synergyDelta != null
                            ? Math.round(s.synergyDelta * 1000) / 10
                            : null;
                        const allyUiRole = apiRoleToUiRole(s.allyRole);
                        return (
                          <MatchupRow
                            key={`${s.allyChampionId}-${s.allyRole}`}
                            championId={s.allyChampionId}
                            roleIcon={ROLE_ICONS[allyUiRole]}
                            winRate={s.winRate}
                            games={s.games}
                            wrClass="accent"
                            tooltip={{
                              title: `Allied ${allyUiRole}`,
                              body:
                                dPct != null
                                  ? `Duo WR: ${pct(s.winRate)} | Synergy Delta: ${dPct >= 0 ? "+" : ""}${dPct}% | ${s.games.toLocaleString()} games`
                                  : `Duo WR: ${pct(s.winRate)} | ${s.games.toLocaleString()} games`,
                            }}
                            onClick={() => onOpenChampion?.(s.allyChampionId)}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* MATCHUPS TAB */}
        {pageTab === "matchups" ? (
          <div className="champ-tab-stack">
            <div className="champ-two-col">
              {counters.length > 0 ? (
                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">
                      Tough Matchups
                    </span>
                    <span className="champ-page-card-stat muted">
                      GD@14 | WR | Games
                    </span>
                  </div>
                  <div className="champ-list">
                    {counters.map((c) => (
                      <MatchupRow
                        key={c.enemyChampionId}
                        championId={c.enemyChampionId}
                        subtitle={
                          c.csd14 != null
                            ? `CSD@14 ${formatSigned(c.csd14)}`
                            : undefined
                        }
                        winRate={c.winRate}
                        games={c.games}
                        rightTag={
                          c.gd14 != null ? formatSigned(c.gd14) : null
                        }
                        rightTone={
                          c.gd14 != null ? (c.gd14 >= 0 ? "pos" : "neg") : ""
                        }
                        wrClass="neg"
                        onClick={() => onOpenChampion?.(c.enemyChampionId)}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {strongAgainst.length > 0 ? (
                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">
                      Strong Against
                    </span>
                    <span className="champ-page-card-stat muted">
                      GD@14 | WR | Games
                    </span>
                  </div>
                  <div className="champ-list">
                    {strongAgainst.map((c) => (
                      <MatchupRow
                        key={c.enemyChampionId}
                        championId={c.enemyChampionId}
                        subtitle={
                          c.csd14 != null
                            ? `CSD@14 ${formatSigned(c.csd14)}`
                            : undefined
                        }
                        winRate={c.winRate}
                        games={c.games}
                        rightTag={
                          c.gd14 != null ? formatSigned(c.gd14) : null
                        }
                        rightTone={
                          c.gd14 != null ? (c.gd14 >= 0 ? "pos" : "neg") : ""
                        }
                        wrClass="pos"
                        onClick={() => onOpenChampion?.(c.enemyChampionId)}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {synergies.length > 0 ? (
              <div className="champ-page-card">
                <div className="champ-page-card-head">
                  <span className="champ-page-section-title">
                    Best With (Allied Synergies)
                  </span>
                  <span className="champ-page-card-stat muted">
                    Synergy Delta | Duo WR | Games
                  </span>
                </div>
                <div className="champ-list is-two-col">
                  {synergies.map((s) => {
                    const dPct =
                      s.synergyDelta != null
                        ? Math.round(s.synergyDelta * 1000) / 10
                        : null;
                    const allyUiRole = apiRoleToUiRole(s.allyRole);
                    return (
                      <MatchupRow
                        key={`${s.allyChampionId}-${s.allyRole}`}
                        championId={s.allyChampionId}
                        roleIcon={ROLE_ICONS[allyUiRole]}
                        winRate={s.winRate}
                        games={s.games}
                        rightTag={
                          dPct != null
                            ? `${dPct >= 0 ? "+" : ""}${dPct}%`
                            : null
                        }
                        rightTone={
                          dPct != null ? (dPct >= 0 ? "pos" : "neg") : ""
                        }
                        wrClass="accent"
                        onClick={() => onOpenChampion?.(s.allyChampionId)}
                      />
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* TRENDS TAB */}
        {pageTab === "trends" && hasTrends ? (
          <div className="champ-tab-stack">
            <DurationBarChart curve={durationCurve} />

            <div className="champ-two-col">
              {firstItems.length > 0 ? (
                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">
                      First Item Rush
                    </span>
                    <span className="champ-page-card-stat muted">
                      Avg Buy | WR | Games
                    </span>
                  </div>
                  <div className="champ-list">
                    {firstItems.map((st) => {
                      const itemId = Number(st.key);
                      if (!Number.isFinite(itemId) || itemId <= 0) return null;
                      const name = itemTip(itemId)?.title ?? `Item ${itemId}`;
                      const timing = formatMsMinSec(st.avgCompletionMs);
                      const tone = wrTone(st.winRate);
                      return (
                        <div key={st.key} className="champ-list-row is-static">
                          <ItemIcon itemId={itemId} size={32} />
                          <div className="champ-list-name">
                            <strong>{name}</strong>
                          </div>
                          <div className="champ-list-metrics">
                            {timing ? (
                              <span className="champ-list-tag">{timing}</span>
                            ) : null}
                            <span
                              className={`champ-list-wr${tone ? ` is-${tone}` : ""}`}
                            >
                              {pct(st.winRate)}
                            </span>
                            <span className="champ-list-games muted">
                              {st.games.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {keystones.length > 0 ? (
                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">Keystones</span>
                    <span className="champ-page-card-stat muted">
                      WR | Games
                    </span>
                  </div>
                  <div className="champ-list">
                    {keystones.map((st) => {
                      const perkId = Number(st.key);
                      if (!Number.isFinite(perkId) || perkId <= 0) return null;
                      const name = runeTip(perkId)?.title ?? `Rune ${perkId}`;
                      const tone = wrTone(st.winRate);
                      return (
                        <div key={st.key} className="champ-list-row is-static">
                          <RuneIcon perkId={perkId} size={32} active />
                          <div className="champ-list-name">
                            <strong>{name}</strong>
                          </div>
                          <div className="champ-list-metrics">
                            <span
                              className={`champ-list-wr${tone ? ` is-${tone}` : ""}`}
                            >
                              {pct(st.winRate)}
                            </span>
                            <span className="champ-list-games muted">
                              {st.games.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            {adBoot || apBoot || adSit.length > 0 || apSit.length > 0 ? (
              <div className="champ-two-col">
                {adBoot || adSit.length > 0 ? (
                  <div className="champ-page-card">
                    <div className="champ-page-card-head">
                      <span className="champ-page-section-title">
                        vs Heavy <span className="dmg-ad-text">AD</span> Comp
                      </span>
                    </div>
                    <div className="champ-list">
                      {[...(adBoot ? [adBoot] : []), ...adSit].map((st) => {
                        const itemId = adaptiveItemId(st);
                        if (itemId <= 0) return null;
                        const name = itemTip(itemId)?.title ?? `Item ${itemId}`;
                        const tone = wrTone(st.winRate);
                        return (
                          <div
                            key={`ad-${st.key}`}
                            className="champ-list-row is-static"
                          >
                            <ItemIcon itemId={itemId} size={30} />
                            <div className="champ-list-name">
                              <strong>{name}</strong>
                            </div>
                            <div className="champ-list-metrics">
                              <span
                                className={`champ-list-wr${tone ? ` is-${tone}` : ""}`}
                              >
                                {pct(st.winRate)}
                              </span>
                              <span className="champ-list-games muted">
                                {st.games.toLocaleString()}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {apBoot || apSit.length > 0 ? (
                  <div className="champ-page-card">
                    <div className="champ-page-card-head">
                      <span className="champ-page-section-title">
                        vs Heavy <span className="dmg-ap-text">AP</span> Comp
                      </span>
                    </div>
                    <div className="champ-list">
                      {[...(apBoot ? [apBoot] : []), ...apSit].map((st) => {
                        const itemId = adaptiveItemId(st);
                        if (itemId <= 0) return null;
                        const name = itemTip(itemId)?.title ?? `Item ${itemId}`;
                        const tone = wrTone(st.winRate);
                        return (
                          <div
                            key={`ap-${st.key}`}
                            className="champ-list-row is-static"
                          >
                            <ItemIcon itemId={itemId} size={30} />
                            <div className="champ-list-name">
                              <strong>{name}</strong>
                            </div>
                            <div className="champ-list-metrics">
                              <span
                                className={`champ-list-wr${tone ? ` is-${tone}` : ""}`}
                              >
                                {pct(st.winRate)}
                              </span>
                              <span className="champ-list-games muted">
                                {st.games.toLocaleString()}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
