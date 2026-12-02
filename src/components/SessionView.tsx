import {
  phaseLabel,
  sessionKindFromPhase,
} from "../lib/lcuPhase";
import type { AppSettings } from "../lib/types";
import type { LcuSessionState } from "../lib/useLcuSession";
import { ChampSelectPanel } from "./ChampSelectPanel";
import { LiveGamePanel } from "./LiveGamePanel";

type Props = {
  session: LcuSessionState;
  settings: AppSettings;
  patch: string | null;
};

export function SessionView({ session, settings, patch }: Props) {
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

  if (kind === "lobby") {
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

  return (
    <section className="panel session-idle">
      <h2>Session</h2>
      {!session.connected ? (
        <p className="muted">
          Waiting for League Client…{" "}
          {session.error ? (
            <span className="error">{session.error}</span>
          ) : (
            "auto-connecting"
          )}
        </p>
      ) : (
        <p className="muted">
          {phaseLabel(
            session.connected,
            session.phase,
            session.inGame,
            session.lobbyMemberCount,
          )}
          . Champ select and live game will appear here automatically.
        </p>
      )}
    </section>
  );
}
