import { useState } from "react";
import { resetOverlayPositions } from "./LiveOverlay";
import {
  pushOverlaySettings,
  setOverlayPreview,
} from "../lib/useOverlayHudBridge";
import { api } from "../lib/tauri";
import {
  LIVE_HUD_OVERLAY_ID,
  normalizeLiveHudOverlay,
  type AppSettings,
  type InteractionMode,
  type LiveHudOverlaySettings,
  type OverlayBuildLayout,
  type OverlayWidgetId,
  type OverlayWidgetSettings,
} from "../lib/types";

type Props = {
  settings: AppSettings;
  onSettingsChange: (next: AppSettings) => void;
};

const WIDGET_LABELS: Record<OverlayWidgetId, string> = {
  skill: "Ability order",
  build: "Item build",
  gold: "Gold leads",
};

function hudOf(settings: AppSettings): LiveHudOverlaySettings {
  return normalizeLiveHudOverlay(settings.overlays?.liveHudOverlay);
}

export function OverlaySettingsPanel({ settings, onSettingsChange }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const hud = hudOf(settings);

  async function persist(nextHud: LiveHudOverlaySettings, note?: string) {
    setError(null);
    const next: AppSettings = {
      ...settings,
      overlays: { liveHudOverlay: nextHud },
    };
    onSettingsChange(next);
    try {
      await api.saveSettings(next);
      await pushOverlaySettings(nextHud);
      if (note) setMessage(note);
    } catch (e) {
      setError(String(e));
    }
  }

  async function updateMode(mode: InteractionMode) {
    const nextHud = { ...hud, interactionMode: mode };
    await persist(nextHud);
    try {
      await api.setOverlayInteraction(LIVE_HUD_OVERLAY_ID, mode);
      setMessage(
        mode === "clickThrough"
          ? "Click-through on — clicks pass to League"
          : "Interactive — drag widgets; use × to leave",
      );
    } catch (e) {
      setError(String(e));
    }
  }

  async function enterInteractive() {
    setError(null);
    const nextHud: LiveHudOverlaySettings = {
      ...hud,
      interactionMode: "interactive",
    };
    onSettingsChange({
      ...settings,
      overlays: { liveHudOverlay: nextHud },
    });
    try {
      await api.saveSettings({
        ...settings,
        overlays: { liveHudOverlay: nextHud },
      });
      await pushOverlaySettings(nextHud);
      await api.showOverlay(LIVE_HUD_OVERLAY_ID);
      await setOverlayPreview(true);
      await api.setOverlayInteraction(LIVE_HUD_OVERLAY_ID, "interactive");
      setMessage("Interactive — drag widgets; press × on the overlay to leave");
    } catch (e) {
      setError(String(e));
    }
  }

  async function toggleMaster(enabled: boolean) {
    const nextHud = { ...hud, enabled };
    await persist(nextHud, enabled ? "Live HUD enabled" : "Live HUD disabled");
    if (!enabled) {
      try {
        await setOverlayPreview(false);
        await api.hideOverlay(LIVE_HUD_OVERLAY_ID);
      } catch (e) {
        setError(String(e));
      }
    }
  }

  async function patchWidget(
    id: OverlayWidgetId,
    patch: Partial<OverlayWidgetSettings>,
    note?: string,
  ) {
    const nextHud: LiveHudOverlaySettings = {
      ...hud,
      widgets: {
        ...hud.widgets,
        [id]: { ...hud.widgets[id], ...patch },
      },
    };
    await persist(nextHud, note);
  }

  async function showPreview() {
    setError(null);
    try {
      await api.showOverlay(LIVE_HUD_OVERLAY_ID);
      await pushOverlaySettings(hud);
      await setOverlayPreview(true);
      setMessage("Preview open — switch to Interactive to drag");
    } catch (e) {
      setError(String(e));
    }
  }

  async function hideOverlay() {
    setError(null);
    try {
      await setOverlayPreview(false);
      await api.hideOverlay(LIVE_HUD_OVERLAY_ID);
      setMessage("Overlay hidden");
    } catch (e) {
      setError(String(e));
    }
  }

  async function resetPositions() {
    const nextHud = resetOverlayPositions(hud);
    await persist(nextHud, "Positions reset");
  }

  return (
    <section className="settings-category" aria-labelledby="settings-overlays">
      <div className="settings-category-head">
        <h3 id="settings-overlays">Overlays</h3>
        <p className="muted">
          Live HUD: ability order, item build, and gold leads. Open Interactive
          to drag widgets (use the X on the overlay to leave). Keep
          click-through on during games so clicks reach League.
        </p>
      </div>
      <div className="settings-fields">
        {error && <p className="error">{error}</p>}
        {message && <p className="ok-msg">{message}</p>}

        <div className="overlay-master">
          <label className="check">
            <input
              type="checkbox"
              checked={hud.enabled}
              onChange={(e) => toggleMaster(e.target.checked)}
            />
            Enable Live HUD
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={hud.interactionMode === "clickThrough"}
              onChange={(e) =>
                updateMode(
                  e.target.checked ? "clickThrough" : "interactive",
                )
              }
            />
            Click-through
          </label>
          <div className="form-row settings-actions">
            <button
              type="button"
              onClick={() => void enterInteractive()}
            >
              Interactive
            </button>
            <button type="button" onClick={() => showPreview()}>
              Show
            </button>
            <button type="button" onClick={() => hideOverlay()}>
              Hide
            </button>
            <button type="button" onClick={() => resetPositions()}>
              Reset positions
            </button>
          </div>
        </div>

        <div className="overlay-widget-list">
          {(Object.keys(WIDGET_LABELS) as OverlayWidgetId[]).map((id) => {
            const w = hud.widgets[id];
            return (
              <div className="overlay-widget-card" key={id}>
                <div className="overlay-widget-card-head">
                  <strong>{WIDGET_LABELS[id]}</strong>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={w.enabled}
                      onChange={(e) =>
                        patchWidget(id, { enabled: e.target.checked })
                      }
                    />
                    Show
                  </label>
                </div>
                <div className="overlay-widget-fields">
                  <label>
                    Background
                    <input
                      type="color"
                      value={
                        /^#[0-9a-fA-F]{6}$/.test(w.background)
                          ? w.background
                          : "#0e1116"
                      }
                      onChange={(e) =>
                        patchWidget(id, { background: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Transparency
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={w.opacity}
                      onChange={(e) =>
                        patchWidget(id, {
                          opacity: Number(e.target.value),
                        })
                      }
                    />
                    <span className="muted overlay-opacity-val">
                      {w.opacity}%
                    </span>
                  </label>
                  {id === "build" ? (
                    <>
                      <label>
                        Layout
                        <select
                          value={
                            w.layout === "vertical" ? "vertical" : "horizontal"
                          }
                          onChange={(e) =>
                            patchWidget(id, {
                              layout: e.target.value as OverlayBuildLayout,
                            })
                          }
                        >
                          <option value="horizontal">Horizontal</option>
                          <option value="vertical">Vertical</option>
                        </select>
                      </label>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={w.showAlternatives !== false}
                          onChange={(e) =>
                            patchWidget(id, {
                              showAlternatives: e.target.checked,
                            })
                          }
                        />
                        Show alternatives
                      </label>
                    </>
                  ) : null}
                  {id === "gold" ? (
                    <label>
                      Font size
                      <input
                        type="range"
                        min={10}
                        max={28}
                        value={w.fontSize ?? 16}
                        onChange={(e) =>
                          patchWidget(id, {
                            fontSize: Number(e.target.value),
                          })
                        }
                      />
                      <span className="muted overlay-opacity-val">
                        {w.fontSize ?? 16}px
                      </span>
                    </label>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
