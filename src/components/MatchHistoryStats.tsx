import { championIconUrl, profileIconUrl } from "../lib/ddragon";
import {
  computeChampionStats,
  computeOverallStats,
  computeRecentlyPlayedWith,
  computeRoleStats,
  type RoleStats,
} from "../lib/matchStats";
import type { SummonerInfo } from "../lib/types";
import type { MatchSummary } from "./MatchHistoryPanel";
import { LANE_ORDER, ROLE_ICONS } from "./TeamPlayerCell";

type Props = {
  matches: MatchSummary[];
  onSelectPlayer?: (player: SummonerInfo) => void;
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

function RoleBars({ roles }: { roles: RoleStats[] }) {
  const byRole = new Map(roles.map((r) => [r.role, r]));
  const maxGames = Math.max(
    ...LANE_ORDER.map((lane) => byRole.get(lane)?.games ?? 0),
    1,
  );

  return (
    <div className="match-stats-role-bars">
      {LANE_ORDER.map((lane) => {
        const r = byRole.get(lane);
        const games = r?.games ?? 0;
        const fillPct = games > 0 ? (games / maxGames) * 100 : 0;
        const iconSrc = ROLE_ICONS[lane];
        return (
          <div
            className={`match-stats-role-col${games === 0 ? " is-empty" : ""}`}
            key={lane}
            title={
              games > 0
                ? `${lane}: ${games} games | ${r!.wins}W-${r!.losses}L | ${r!.winRate}% WR`
                : `${lane}: no games`
            }
          >
            <div className="match-stats-role-bar-track">
              {games > 0 ? (
                <div
                  className="match-stats-role-bar-fill"
                  style={{ height: `${fillPct}%` }}
                />
              ) : null}
            </div>
            <div className="match-stats-role-caption">
              {iconSrc ? (
                <img
                  className="match-stats-role-icon"
                  src={iconSrc}
                  alt={lane}
                  width={16}
                  height={16}
                />
              ) : (
                <span className="match-stats-role-fallback">{lane[0]}</span>
              )}
              <span className="match-stats-role-games">{games}</span>
              <span className="match-stats-role-wr">
                {games > 0 ? `${r!.winRate}%` : "—"}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function MatchHistoryStats({ matches, onSelectPlayer }: Props) {
  const overall = computeOverallStats(matches);
  const champs = computeChampionStats(matches, 6);
  const roles = computeRoleStats(matches);
  const recentWith = computeRecentlyPlayedWith(matches, 12);

  if (!overall) return null;

  return (
    <div className="match-stats-wrap">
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
          <RoleBars roles={roles} />
        </div>
      </div>

      {recentWith.length > 0 ? (
        <div className="match-stats-block match-stats-recent-block">
          <div className="match-stats-label">Recently played with</div>
          <ul className="match-stats-recent-list">
            {recentWith.map((p) => {
              const icon = p.profileIconId
                ? profileIconUrl(p.profileIconId)
                : null;
              const champIcon = p.champion
                ? championIconUrl(p.champion)
                : null;
              const canOpen =
                Boolean(onSelectPlayer) &&
                ((p.gameName && p.tagLine) || p.puuid);
              const decided = p.wins + p.losses;
              const body = (
                <>
                  <span className="match-stats-recent-avatars">
                    {icon ? (
                      <img
                        className="match-stats-recent-icon"
                        src={icon}
                        alt=""
                        width={28}
                        height={28}
                      />
                    ) : (
                      <span className="match-stats-recent-icon placeholder" />
                    )}
                    {champIcon ? (
                      <img
                        className="match-stats-recent-champ"
                        src={champIcon}
                        alt=""
                        width={18}
                        height={18}
                      />
                    ) : null}
                  </span>
                  <span className="match-stats-recent-meta">
                    <span className="match-stats-recent-name">
                      {p.gameName && p.tagLine ? (
                        <>
                          {p.gameName}
                          <span className="muted">#{p.tagLine}</span>
                        </>
                      ) : (
                        p.name
                      )}
                    </span>
                    <span className="match-stats-recent-stats muted">
                      {p.games}G
                      {decided > 0
                        ? ` | ${p.wins}W-${p.losses}L | ${p.winRate}%`
                        : ""}
                    </span>
                  </span>
                </>
              );

              return (
                <li key={p.key}>
                  {canOpen ? (
                    <button
                      type="button"
                      className="match-stats-recent-btn"
                      onClick={() =>
                        onSelectPlayer?.({
                          puuid: p.puuid || undefined,
                          gameName: p.gameName || undefined,
                          tagLine: p.tagLine || undefined,
                          displayName: p.name,
                          profileIconId: p.profileIconId,
                        })
                      }
                    >
                      {body}
                    </button>
                  ) : (
                    <div className="match-stats-recent-btn is-static">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
