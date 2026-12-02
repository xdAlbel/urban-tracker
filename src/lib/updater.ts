import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export type UpdatePhase =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "downloading"; version: string; progress: number | null }
  | { status: "installing"; version: string }
  | { status: "restarting"; version: string }
  | { status: "error"; message: string };

export type UpdateStatusListener = (phase: UpdatePhase) => void;

/**
 * One-shot launch update check. No timers, no background polling.
 * Safe to call once from MainApp mount; failures are silent unless a listener is provided.
 */
export async function checkForUpdateOnLaunch(
  onStatus?: UpdateStatusListener,
): Promise<void> {
  // Dev builds are unsigned / not installed - skip so startup stays clean.
  if (import.meta.env.DEV) return;

  onStatus?.({ status: "checking" });

  try {
    const update = await check();
    if (!update) {
      onStatus?.({ status: "idle" });
      return;
    }

    let downloaded = 0;
    let contentLength: number | null = null;

    onStatus?.({
      status: "downloading",
      version: update.version,
      progress: null,
    });

    await update.downloadAndInstall((event) => {
      switch (event.event) {
        case "Started":
          contentLength = event.data.contentLength ?? null;
          downloaded = 0;
          onStatus?.({
            status: "downloading",
            version: update.version,
            progress: contentLength ? 0 : null,
          });
          break;
        case "Progress":
          downloaded += event.data.chunkLength;
          onStatus?.({
            status: "downloading",
            version: update.version,
            progress:
              contentLength && contentLength > 0
                ? Math.min(1, downloaded / contentLength)
                : null,
          });
          break;
        case "Finished":
          onStatus?.({ status: "installing", version: update.version });
          break;
      }
    });

    onStatus?.({ status: "restarting", version: update.version });
    await relaunch();
  } catch (err) {
    // Offline / no release yet / network blip - never block the app.
    const message = err instanceof Error ? err.message : String(err);
    console.warn("[updater]", message);
    onStatus?.({ status: "error", message });
  }
}
