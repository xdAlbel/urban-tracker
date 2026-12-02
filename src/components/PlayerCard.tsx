import { phaseLabel, ringToneFromState, type RingTone } from "../lib/lcuPhase";
import { profileIconUrl } from "../lib/ddragon";
import type { SummonerInfo } from "../lib/types";
import { hasSummonerIdentity, summonerDisplayName } from "../lib/types";

type Props = {
  connected: boolean;
  phase: string;
  inGame: boolean;
  lobbyMemberCount: number;
  summoner: SummonerInfo | null;
  onOpenProfile?: () => void;
};

export function PlayerCard({
  connected,
  phase,
  inGame,
  lobbyMemberCount,
  summoner,
  onOpenProfile,
}: Props) {
  const tone: RingTone = ringToneFromState(
    connected,
    phase,
    inGame,
    lobbyMemberCount,
  );
  const label = phaseLabel(connected, phase, inGame, lobbyMemberCount);
  const iconId = summoner?.profileIconId ?? 29;
  const src = profileIconUrl(iconId);
  const canOpen = Boolean(hasSummonerIdentity(summoner) && onOpenProfile);
  const name = summonerDisplayName(summoner);

  return (
    <button
      type="button"
      className={`player-card ring-${tone}${canOpen ? " clickable" : ""}`}
      onClick={(e) => {
        if (!canOpen) return;
        onOpenProfile?.();
        e.currentTarget.blur();
      }}
      disabled={!canOpen}
      title={canOpen ? "Open my profile" : undefined}
      aria-label={canOpen ? "Open my profile" : name}
    >
      <div className="player-avatar-wrap">
        {src ? (
          <img className="player-avatar" src={src} alt="" />
        ) : (
          <div className="player-avatar placeholder" />
        )}
      </div>
      <div className="player-meta">
        <div className="player-name" title={name}>
          {name}
        </div>
        <div className="player-phase">{label}</div>
      </div>
    </button>
  );
}
