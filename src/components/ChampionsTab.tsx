import { championIconUrl } from "../lib/ddragon";
import {
  aggregateChampions,
  CHAMP_TIERS,
  formatCompact,
  groupByTier,
  type ChampionAgg,
} from "../lib/championTier";
import type { MatchSummary } from "./MatchHistoryPanel";

type Props = {
  matches: MatchSummary[];
  loading?: boolean;
};

function ColHeader() {
  return (
    <div className="champ-tier-cols champ-tier-col-header" aria-hidden={false}>
      <span className="champ-tier-identity">Champion</span>
      <span>WR</span>
      <span>Kills</span>
      <span>Deaths</span>
      <span>Assists</span>
      <span>Avg CS</span>
      <span>Damage</span>
      <span>Gold</span>
      <span>Multi</span>
    </div>
  );
}

function ChampRow({ row }: { row: ChampionAgg }) {
  const icon = championIconUrl(row.champion);
  return (
    <article className="champ-tier-cols champ-tier-row">
      <div className="champ-tier-identity">
        {icon ? (
          <img src={icon} alt="" width={48} height={48} />
        ) : (
          <span className="champ-tier-icon-empty" />
        )}
        <div className="champ-tier-name-block">
          <strong>{row.champion}</strong>
          <span className="muted">
            {row.wins}W / {row.losses}L
          </span>
        </div>
      </div>

      <div className="champ-tier-stat">
        <strong>{row.winRate}%</strong>
      </div>

      <div className="champ-tier-stat">
        <strong className={row.avgKda > 3 ? "is-good-kda" : undefined}>
          {row.avgKills}
        </strong>
        <span className="muted champ-tier-stat-sub">{row.totalKills} total</span>
      </div>

      <div className="champ-tier-stat">
        <strong className={row.avgKda < 0.5 ? "is-bad-kda" : undefined}>
          {row.avgDeaths}
        </strong>
        <span className="muted champ-tier-stat-sub">{row.totalDeaths} total</span>
      </div>

      <div className="champ-tier-stat">
        <strong>{row.avgAssists}</strong>
        <span className="muted champ-tier-stat-sub">{row.totalAssists} total</span>
      </div>

      <div className="champ-tier-stat">
        <strong>{row.avgCs}</strong>
      </div>

      <div className="champ-tier-stat">
        <strong>{formatCompact(row.avgDamage)}</strong>
        <span className="muted champ-tier-stat-sub">
          {formatCompact(row.totalDamage)} total
        </span>
      </div>

      <div className="champ-tier-stat">
        <strong>{formatCompact(row.avgGold)}</strong>
        <span className="muted champ-tier-stat-sub">
          {formatCompact(row.totalGold)} total
        </span>
      </div>

      <div className="champ-tier-multikills">
        <span title="Doubles">
          <i className="mk-shape mk-circle" aria-hidden />
          {row.doubleKills}
        </span>
        <span title="Triples">
          <i className="mk-shape mk-triangle" aria-hidden />
          {row.tripleKills}
        </span>
        <span title="Quadras">
          <i className="mk-shape mk-square" aria-hidden />
          {row.quadraKills}
        </span>
        <span title="Pentas">
          <i className="mk-shape mk-pentagon" aria-hidden />
          {row.pentaKills}
        </span>
      </div>
    </article>
  );
}

export function ChampionsTab({ matches, loading }: Props) {
  const usable = matches.filter((m) => m.champion && m.champion !== "-");
  const rows = aggregateChampions(usable).filter((r) => r.games >= 2);
  const byTier = groupByTier(rows);

  if (loading && usable.length === 0) {
    return null;
  }

  if (usable.length === 0) {
    return (
      <p className="muted">
        No recent matches yet. Open History first (or wait for it to finish
        loading) - champions are ranked from those games.
      </p>
    );
  }

  if (rows.length === 0) {
    return <p className="muted">No champions with 2+ recent games yet.</p>;
  }

  return (
    <section className="champ-tier-list">
      <ColHeader />
      {CHAMP_TIERS.map((tier) => {
        const list = byTier[tier];
        if (list.length === 0) return null;
        return (
          <div key={tier} className={`champ-tier-band tier-${tier.toLowerCase()}`}>
            <header className="champ-tier-header">
              <span className="champ-tier-letter">{tier}</span>
              <span className="muted">
                {list.length} champ{list.length === 1 ? "" : "s"}
              </span>
            </header>
            <div className="champ-tier-rows">
              {list.map((row) => (
                <ChampRow key={row.champion} row={row} />
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}
