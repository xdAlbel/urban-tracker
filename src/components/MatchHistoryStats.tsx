import { championIconUrl } from "../lib/ddragon";
import {
  computeChampionStats,
  computeOverallStats,
  computeRoleStats,
  type MatchStatRow,
} from "../lib/matchStats";
import { ROLE_ICONS } from "./TeamPlayerCell";

type Props = {
  matches: MatchStatRow[];
};

function WinLossDonut({
  wins,
  losses,
  winRate,
}: {
  wins: number;
  losses: number;
  winRate: number;
}) {
  const total = Math.max(wins + losses, 1);
  const size = 108;
  const stroke = 12;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const winLen = (wins / total) * c;
  const lossLen = (losses / total) * c;

  return (
    <div className="stats-donut" aria-label={`${winRate}% win rate`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle
            className="stats-donut-track"
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
          />
          {losses > 0 && (
            <circle
              className="stats-donut-loss"
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              strokeWidth={stroke}
              strokeDasharray={`${lossLen} ${c - lossLen}`}
              strokeDashoffset={-winLen}
              strokeLinecap="butt"
            />
          )}
          {wins > 0 && (
            <circle
              className="stats-donut-win"
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              strokeWidth={stroke}
              strokeDasharray={`${winLen} ${c - winLen}`}
              strokeDashoffset={0}
              strokeLinecap="butt"
            />
          )}
        </g>
      </svg>
      <div className="stats-donut-center">
        <strong>{winRate}%</strong>
        <span>
          {wins}W {losses}L
        </span>
      </div>
    </div>
  );
}

function RoleBars({
  roles,
}: {
  roles: ReturnType<typeof computeRoleStats>;
}) {
  const maxGames = Math.max(...roles.map((r) => r.games), 1);

  return (
    <div className="match-stats-role-bars">
      {roles.map((r) => {
        const iconSrc = ROLE_ICONS[r.role];
        const fillPct = Math.max(8, (r.games / maxGames) * 100);
        return (
          <div className="match-stats-role-col" key={r.role}>
            <div className="match-stats-role-bar-track" title={`${r.games} games`}>
              <div
                className="match-stats-role-bar-fill"
                style={{ height: `${fillPct}%` }}
              />
            </div>
            <div className="match-stats-role-caption">
              {iconSrc ? (
                <img
                  className="match-stats-role-icon"
                  src={iconSrc}
                  alt={r.role}
                  width={16}
                  height={16}
                />
              ) : (
                <span className="match-stats-role-fallback">{r.role[0]}</span>
              )}
              <span>{r.winRate}%</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function MatchHistoryStats({ matches }: Props) {
  const overall = computeOverallStats(matches);
  const champs = computeChampionStats(matches, 6);
  const roles = computeRoleStats(matches);

  if (!overall) return null;

  return (
    <div className="match-stats">
      <div className="match-stats-block match-stats-donut-block">
        <WinLossDonut
          wins={overall.wins}
          losses={overall.losses}
          winRate={overall.winRate}
        />
      </div>

      <div className="match-stats-block match-stats-kda-block">
        <div className="match-stats-label">Average KDA</div>
        <div className="match-stats-kda-line">
          {overall.avgKills} / {overall.avgDeaths} / {overall.avgAssists}
        </div>
        <div className="match-stats-kda-ratio">{overall.kdaRatio} KDA</div>
      </div>

      <div className="match-stats-block match-stats-champs-block">
        <div className="match-stats-label">Most played</div>
        <ul className="match-stats-champ-list">
          {champs.map((c) => {
            const icon = championIconUrl(c.champion);
            return (
              <li key={c.champion}>
                {icon ? (
                  <img src={icon} alt="" width={28} height={28} />
                ) : (
                  <span className="item-empty" />
                )}
                <div className="match-stats-champ-meta">
                  <div className="match-stats-champ-top">
                    <span className="match-stats-champ-name">{c.champion}</span>
                    <span className="muted">
                      {c.wins}W-{c.losses}L
                    </span>
                  </div>
                  <div className="match-stats-champ-bottom muted">
                    {c.avgKills}/{c.avgDeaths}/{c.avgAssists} | {c.kdaRatio}{" "}
                    KDA | {c.winRate}%
                  </div>
                </div>
              </li>
            );
          })}
          {champs.length === 0 && (
            <li className="muted">No champion data</li>
          )}
        </ul>
      </div>

      <div className="match-stats-block match-stats-roles-block">
        <div className="match-stats-label">Roles</div>
        {roles.length > 0 ? (
          <RoleBars roles={roles} />
        ) : (
          <p className="muted">No role data</p>
        )}
      </div>
    </div>
  );
}
