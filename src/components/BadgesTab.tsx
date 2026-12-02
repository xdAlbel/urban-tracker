import { useEffect, useMemo, useState } from "react";
import {
  compareRanksDesc,
  formatBadgeRank,
  isApexTier,
  rankCrestUrl,
  rankLpPercent,
} from "../lib/rankAssets";
import { api } from "../lib/tauri";
import type { AppSettings, SummonerInfo } from "../lib/types";
import { summonerRiotId } from "../lib/types";
import {
  urbanGetAccount,
  urbanListBadges,
  urbanLookupAccount,
  type UrbanBadge,
  type UrbanBadgeAward,
  type UrbanBadgeRank,
  type UrbanAccountResponse,
} from "../lib/urbanApi";
import { GameTooltip } from "./GameTooltip";

type Props = {
  identity: SummonerInfo | null;
  /** Bump after match history badge sync so this tab reloads Urban data. */
  refreshKey?: number;
};

type BadgeCardModel = {
  key: string;
  title: string;
  description: string;
  polarity: "positive" | "negative";
  rank: UrbanBadgeRank;
  count: number;
};

const DEFAULT_RANK = (badgeKey: string): UrbanBadgeRank => ({
  badgeKey,
  tier: "IRON",
  division: "IV",
  lp: 0,
});

/**
 * Load badges from Urban only - never call Riot.
 * Prefer Riot ID lookup; fall back to stored puuid if present.
 */
async function loadUrbanAccount(
  baseUrl: string,
  identity: SummonerInfo | null,
): Promise<UrbanAccountResponse | null> {
  const riotId = summonerRiotId(identity);
  if (riotId) {
    try {
      return await urbanLookupAccount(
        baseUrl,
        riotId.gameName,
        riotId.tagLine,
      );
    } catch (e) {
      const msg = String(e);
      if (!msg.includes("404") && !msg.toLowerCase().includes("not found")) {
        throw e;
      }
    }
  }

  const puuid = identity?.puuid?.trim() ?? "";
  if (puuid) {
    try {
      return await urbanGetAccount(baseUrl, puuid);
    } catch (e) {
      const msg = String(e);
      if (!msg.includes("404") && !msg.toLowerCase().includes("not found")) {
        throw e;
      }
    }
  }

  return null;
}

export function BadgesTab({ identity, refreshKey = 0 }: Props) {
  const [catalog, setCatalog] = useState<UrbanBadge[]>([]);
  const [ranks, setRanks] = useState<UrbanBadgeRank[]>([]);
  const [awards, setAwards] = useState<UrbanBadgeAward[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasAccount, setHasAccount] = useState(false);

  const riotId = summonerRiotId(identity);
  const identityKey =
    (identity?.puuid?.trim() ||
      `${riotId?.gameName ?? ""}#${riotId?.tagLine ?? ""}`) +
    "|" +
    String(refreshKey);

  useEffect(() => {
    // Wait for history badge sync (refreshKey >= 1) so we don't load then reload.
    if (refreshKey < 1) {
      setCatalog([]);
      setRanks([]);
      setAwards([]);
      setHasAccount(false);
      setError(null);
      setBusy(false);
      return;
    }

    let cancelled = false;

    async function load() {
      setBusy(true);
      setError(null);

      try {
        if (!riotId && !identity?.puuid?.trim()) {
          throw new Error("Connect to League or set a Riot ID.");
        }

        const settings: AppSettings = await api.getSettings();
        const baseUrl = (settings.urbanApiBaseUrl || "").trim();
        if (!baseUrl) {
          throw new Error("Set Urban API base URL in Settings.");
        }

        let list: UrbanBadge[] = [];
        try {
          list = await urbanListBadges(baseUrl);
        } catch {
          list = [];
        }

        const data = await loadUrbanAccount(baseUrl, identity);
        if (!cancelled) {
          if (data) {
            setHasAccount(true);
            setRanks(data.badgeRanks ?? []);
            setAwards(data.badges ?? []);
            if (list.length === 0 && data.badges?.length) {
              const seen = new Map<string, UrbanBadge>();
              for (const a of data.badges) {
                if (!seen.has(a.key)) {
                  seen.set(a.key, {
                    key: a.key,
                    title: a.title,
                    description: a.description,
                    iconUrl: a.iconUrl ?? "",
                    polarity: a.polarity,
                  });
                }
              }
              list = [...seen.values()];
            }
          } else {
            setHasAccount(false);
            setRanks([]);
            setAwards([]);
          }
          setCatalog(list);
        }
      } catch (e) {
        if (!cancelled) setError(String(e));
      } finally {
        if (!cancelled) setBusy(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [identityKey]);

  const cards = useMemo(() => {
    const countByKey = new Map<string, number>();
    for (const a of awards) {
      countByKey.set(a.key, (countByKey.get(a.key) ?? 0) + 1);
    }
    const earnedKeys = [...countByKey.keys()];
    const rankByKey = new Map(ranks.map((r) => [r.badgeKey, r]));
    const byKey = new Map(catalog.map((b) => [b.key, b]));

    const models: BadgeCardModel[] = earnedKeys.map((key) => {
      const b = byKey.get(key);
      const sample = awards.find((a) => a.key === key);
      return {
        key,
        title: b?.title ?? sample?.title ?? key,
        description: b?.description ?? sample?.description ?? "",
        polarity:
          (b?.polarity ?? sample?.polarity) === "negative"
            ? "negative"
            : "positive",
        rank: rankByKey.get(key) ?? DEFAULT_RANK(key),
        count: countByKey.get(key) ?? 0,
      };
    });

    const sortFn = (a: BadgeCardModel, b: BadgeCardModel) => {
      const byRank = compareRanksDesc(a.rank, b.rank);
      if (byRank !== 0) return byRank;
      return a.title.localeCompare(b.title);
    };

    return {
      positive: models.filter((m) => m.polarity === "positive").sort(sortFn),
      negative: models.filter((m) => m.polarity === "negative").sort(sortFn),
    };
  }, [catalog, ranks, awards]);

  const earnedCount = cards.positive.length + cards.negative.length;

  if (!riotId && !identity?.puuid?.trim()) {
    return (
      <p className="muted">Connect to the League Client to view badges.</p>
    );
  }

  return (
    <div className="badges-tab">
      {refreshKey < 1 && (
        <p className="muted">Waiting for match history badge sync…</p>
      )}
      {refreshKey >= 1 && busy && <p className="muted">Loading badges…</p>}
      {error && <p className="error">{error}</p>}
      {refreshKey >= 1 && !busy && !error && hasAccount && earnedCount === 0 && (
        <p className="muted">
          No badges earned yet. Load match history to evaluate and save awards.
        </p>
      )}
      {refreshKey >= 1 && !busy && !error && !hasAccount && (
        <p className="muted">
          No Urban account yet. Load match history once (when Riot is available)
          to register and save badges.
        </p>
      )}

      {cards.positive.length > 0 && (
        <section className="badges-section">
          <h3 className="badges-section-title">Positive</h3>
          <ul className="badges-grid">
            {cards.positive.map((g) => (
              <BadgeRankCard key={g.key} model={g} />
            ))}
          </ul>
        </section>
      )}

      {cards.negative.length > 0 && (
        <section className="badges-section">
          <h3 className="badges-section-title">Negative</h3>
          <p className="muted badges-section-hint">
            ×N is times earned (hurts rank). Rank climbs when you avoid them on
            eligible games - not by earning more.
          </p>
          <ul className="badges-grid">
            {cards.negative.map((g) => (
              <BadgeRankCard key={g.key} model={g} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function BadgeRankCard({ model }: { model: BadgeCardModel }) {
  const { rank } = model;
  const crest = rankCrestUrl(rank.tier);
  const label = formatBadgeRank(rank);
  const pct = rankLpPercent(rank);
  const lpText = isApexTier(rank.tier)
    ? `${rank.lp} LP`
    : `${rank.lp} / 100 LP`;

  const tip = {
    title: model.title,
    body: (
      <div className="badge-tip-body">
        {model.description && <p>{model.description}</p>}
        <p className="badge-tip-rank">
          {label} · {lpText}
        </p>
        <p className="badge-tip-rank">
          {model.polarity === "negative"
            ? `Earned ${model.count}× (each earn drops LP)`
            : `Earned ${model.count}×`}
        </p>
        <div
          className={`badge-lp-bar ${model.polarity === "negative" ? "is-neg" : "is-pos"}`}
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={lpText}
        >
          <span className="badge-lp-fill" style={{ width: `${pct}%` }} />
        </div>
      </div>
    ),
  };

  return (
    <li
      className={`badge-card ${model.polarity === "negative" ? "is-neg" : "is-pos"}`}
    >
      <GameTooltip content={tip} className="badge-card-tip">
        <div className="badge-card-inner">
          <img
            className="badge-card-crest"
            src={crest}
            alt={label}
            width={56}
            height={56}
          />
          <div className="badge-card-meta">
            <strong>{model.title}</strong>
            <span className="badge-card-rank">{label}</span>
          </div>
        </div>
      </GameTooltip>
    </li>
  );
}
