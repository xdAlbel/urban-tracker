import { sessionKindFromPhase } from "../lib/lcuPhase";
import type { AppSettings, SummonerInfo } from "../lib/types";
import type { LcuSessionState } from "../lib/useLcuSession";
import { ChampSelectPanel } from "./ChampSelectPanel";
import { LiveGamePanel } from "./LiveGamePanel";
import { PostMatchBrief, type PostGameTarget } from "./PostMatchBrief";

type Props = {
  session: LcuSessionState;
  settings: AppSettings;
  patch: string | null;
  ownSummoner: SummonerInfo | null;
  postGameTarget: PostGameTarget | null;
  onOpenPlayer?: (player: SummonerInfo) => void;
  onOpenChampion?: (championId: number) => void;
  onDismissPostGame?: () => void;
};

export function SessionView({
  session,
  settings,
  patch,
  ownSummoner,
  postGameTarget,
  onOpenPlayer,
  onOpenChampion,
  onDismissPostGame,
}: Props) {
  const kind = sessionKindFromPhase(
    session.phase,
    session.inGame,
    session.lobbyMemberCount,
  );

  if (kind === "champselect") {
    return (
      <ChampSelectPanel
        session={session.champSelect}
        settings={settings}
        patch={patch}
      />
    );
  }

  if (kind === "live") {
    return <LiveGamePanel settings={settings} patch={patch} />;
  }

  if (kind === "readycheck") {
    return (
      <section className="panel session-idle">
        <h2>Ready Check</h2>
        <p className="muted">Accept the ready check in the League client.</p>
      </section>
    );
  }

  if (kind === "postgame" || postGameTarget != null) {
    return (
      <PostMatchBrief
        target={postGameTarget}
        ownSummoner={ownSummoner}
        settings={settings}
        onOpenPlayer={onOpenPlayer}
        onOpenChampion={onOpenChampion}
        onDismiss={onDismissPostGame}
      />
    );
  }

  return (
    <section className="panel session-idle">
      <h2>Lobby</h2>
      <p className="muted">
        In a party with {session.lobbyMemberCount} members. Waiting for champ
        select or queue.
      </p>
    </section>
  );
}
