import type { UpdatePhase } from "../lib/updater";

export function UpdateBanner({ phase }: { phase: UpdatePhase }) {
  if (phase.status === "idle" || phase.status === "error") return null;

  let label = "Checking for updates…";
  let detail: string | null = null;

  if (phase.status === "checking") {
    label = "Checking for updates…";
  } else if (phase.status === "downloading") {
    label = `Downloading v${phase.version}`;
    detail =
      phase.progress == null
        ? null
        : `${Math.round(phase.progress * 100)}%`;
  } else if (phase.status === "installing") {
    label = `Installing v${phase.version}…`;
  } else if (phase.status === "restarting") {
    label = `Restarting into v${phase.version}…`;
  }

  return (
    <div className="update-banner" role="status" aria-live="polite">
      <span className="update-banner-label">{label}</span>
      {detail ? <span className="update-banner-detail">{detail}</span> : null}
      {phase.status === "downloading" && phase.progress != null ? (
        <div className="update-banner-track" aria-hidden>
          <div
            className="update-banner-fill"
            style={{ width: `${Math.round(phase.progress * 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}
