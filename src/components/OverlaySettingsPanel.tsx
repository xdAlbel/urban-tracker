import { useEffect, useState } from "react";
import { Layers } from "lucide-react";
import { resetOverlayPositions } from "./LiveOverlay";
import {
  pushOverlaySettings,
  setOverlayPreview,
} from "../lib/useOverlayHudBridge";
import { api } from "../lib/tauri";
import {
  LIVE_HUD_OVERLAY_ID,
  defaultOverlayWidget,
  normalizeLiveHudOverlay,
  type AppSettings,
  type InteractionMode,
  type LiveHudOverlaySettings,
  type OverlayBuildLayout,
  type OverlayWidgetId,
  type OverlayWidgetSettings,
} from "../lib/types";
import { Toggle } from "./Toggle";

type OverlayCompat = {
  windowMode: "fullscreen" | "borderless" | "windowed" | "unknown";
  compatible: boolean;
  gameWindowFound: boolean;
  message: string | null;
};

type Props = {
  settings: AppSettings;
  onSettingsChange: (next: AppSettings) => void;
};

const WIDGET_LABELS: Record<OverlayWidgetId, string> = {
  skill: "Ability order",
  build: "Item build",
  gold: "Gold leads",
  stacks: "Stack pace",
};

const HEX6 = /^#[0-9a-fA-F]{6}$/;

function normalizeHex(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!s.startsWith("#")) s = `#${s}`;
  if (HEX6.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    const r = s[1];
    const g = s[2];
    const b = s[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

function hudOf(settings: AppSettings): LiveHudOverlaySettings {
  return normalizeLiveHudOverlay(settings.overlays?.liveHudOverlay);
}

export function OverlaySettingsPanel({ settings, onSettingsChange }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [compat, setCompat] = useState<OverlayCompat | null>(null);
  const [hexDrafts, setHexDrafts] = useState<
    Partial<Record<OverlayWidgetId, string>>
  >({});
  const hud = hudOf(settings);

  useEffect(() => {
    let cancelled = false;
    void api
      .overlayCompat()
      .then((next) => {
        if (!cancelled) setCompat(next);
      })
      .catch(() => {
        if (!cancelled) setCompat(null);
      });
    return () => {
      cancelled = true;
    };
  }, [settings.leagueInstallPath]);

  async function persist(nextHud: LiveHudOverlaySettings) {
    setError(null);
    const next: AppSettings = {
      ...settings,
      overlays: { liveHudOverlay: nextHud },
    };
    onSettingsChange(next);
    try {
      await api.saveSettings(next);
      await pushOverlaySettings(nextHud);
    } catch (e) {
      setError(String(e));
    }
  }

  async function updateMode(mode: InteractionMode) {
    const nextHud = { ...hud, interactionMode: mode };
    await persist(nextHud);
    try {
      await api.setOverlayInteraction(LIVE_HUD_OVERLAY_ID, mode);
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
      await api.showOverlay(LIVE_HUD_OVERLAY_ID, { pin: true });
      await setOverlayPreview(true);
      await api.setOverlayInteraction(LIVE_HUD_OVERLAY_ID, "interactive");
    } catch (e) {
      setError(String(e));
    }
  }

  async function toggleMaster(enabled: boolean) {
    const nextHud = { ...hud, enabled };
    await persist(nextHud);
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
  ) {
    const nextHud: LiveHudOverlaySettings = {
      ...hud,
      widgets: {
        ...hud.widgets,
        [id]: { ...hud.widgets[id], ...patch },
      },
    };
    await persist(nextHud);
  }

  async function showPreview() {
    setError(null);
    try {
      await api.showOverlay(LIVE_HUD_OVERLAY_ID, { pin: true });
      await pushOverlaySettings(hud);
      await setOverlayPreview(true);
      try {
        setCompat(await api.overlayCompat());
      } catch {
        /* ignore */
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function hideOverlay() {
    setError(null);
    try {
      await setOverlayPreview(false);
      await api.hideOverlay(LIVE_HUD_OVERLAY_ID);
    } catch (e) {
      setError(String(e));
    }
  }

  async function resetPositions() {
    const nextHud = resetOverlayPositions(hud);
    await persist(nextHud);
  }

  async function resetWidgetStyle(id: OverlayWidgetId) {
    const defaults = defaultOverlayWidget(id);
    setHexDrafts((d) => {
      const copy = { ...d };
      delete copy[id];
      return copy;
    });
    await patchWidget(id, {
      background: defaults.background,
      opacity: defaults.opacity,
    });
  }

  return (
    <section className="settings-category" aria-labelledby="settings-overlays">
      <div className="settings-category-head">
        <span className="settings-category-icon" aria-hidden>
          <Layers size={18} strokeWidth={1.75} />
        </span>
        <div>
          <h3 id="settings-overlays">Overlays</h3>
          <p className="muted">
            Live HUD for ability order, item build, gold, and stack pace
            (stacking champs only). Requires Borderless or Windowed. Keep
            click-through on in games.
          </p>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {compat && !compat.compatible && compat.message && (
        <p className="muted settings-hint">{compat.message}</p>
      )}

      <div className="settings-groups">
        <div className="settings-group">
          <h4 className="settings-group-title">Live HUD</h4>
          <div className="settings-fields">
            <div className="settings-toggle-row">
              <div className="settings-toggle-copy">
                <span className="settings-field-label">Enable Live HUD</span>
                <span className="muted">Show overlay widgets in game</span>
              </div>
              <Toggle
                checked={hud.enabled}
                onChange={(v) => void toggleMaster(v)}
                aria-label="Enable Live HUD"
              />
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-copy">
                <span className="settings-field-label">Click-through</span>
                <span className="muted">Clicks pass through to League</span>
              </div>
              <Toggle
                checked={hud.interactionMode === "clickThrough"}
                onChange={(v) =>
                  void updateMode(v ? "clickThrough" : "interactive")
                }
                aria-label="Click-through"
              />
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-copy">
                <span className="settings-field-label">Widget titles</span>
                <span className="muted">
                  Left-aligned titles on ability, build, gold, and stacks
                </span>
              </div>
              <Toggle
                checked={hud.showTitles !== false}
                onChange={(v) => void persist({ ...hud, showTitles: v })}
                aria-label="Widget titles"
              />
            </div>
            <div className="overlay-control-row">
              <span className="settings-field-label">Rounding</span>
              <div className="overlay-control-end is-slider">
                <input
                  type="range"
                  min={0}
                  max={24}
                  value={hud.borderRadius ?? 10}
                  onChange={(e) =>
                    void persist({
                      ...hud,
                      borderRadius: Number(e.target.value),
                    })
                  }
                  aria-label="Overlay rounding"
                />
                <span className="muted overlay-opacity-val">
                  {hud.borderRadius ?? 10}px
                </span>
              </div>
            </div>
            <div className="form-row settings-actions">
              <button type="button" onClick={() => void enterInteractive()}>
                Interactive
              </button>
              <button type="button" onClick={() => void showPreview()}>
                Show
              </button>
              <button type="button" onClick={() => void hideOverlay()}>
                Hide
              </button>
              <button type="button" onClick={() => void resetPositions()}>
                Reset positions
              </button>
            </div>
          </div>
        </div>

        {(Object.keys(WIDGET_LABELS) as OverlayWidgetId[]).map((id) => {
          const w = hud.widgets[id];
          return (
            <div className="settings-group" key={id}>
              <div className="settings-panel-box">
              <div className="settings-group-head">
                <h4 className="settings-group-title">{WIDGET_LABELS[id]}</h4>
                <Toggle
                  checked={w.enabled}
                  onChange={(v) => void patchWidget(id, { enabled: v })}
                  aria-label={`Show ${WIDGET_LABELS[id]}`}
                />
              </div>
              <div className="settings-fields">
                <div className="overlay-control-row">
                  <span className="settings-field-label">Background</span>
                  <div className="overlay-control-end">
                    <input
                      type="color"
                      value={
                        HEX6.test(w.background) ? w.background : "#0e1116"
                      }
                      onChange={(e) => {
                        const next = e.target.value.toLowerCase();
                        setHexDrafts((d) => {
                          const copy = { ...d };
                          delete copy[id];
                          return copy;
                        });
                        void patchWidget(id, { background: next });
                      }}
                      aria-label={`${WIDGET_LABELS[id]} background picker`}
                    />
                    <input
                      className="overlay-hex-input"
                      type="text"
                      spellCheck={false}
                      maxLength={7}
                      value={hexDrafts[id] ?? w.background}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setHexDrafts((d) => ({ ...d, [id]: raw }));
                        const normalized = normalizeHex(raw);
                        if (normalized) {
                          void patchWidget(id, { background: normalized });
                        }
                      }}
                      onBlur={() => {
                        const draft = hexDrafts[id];
                        if (draft === undefined) return;
                        const normalized = normalizeHex(draft);
                        if (normalized) {
                          void patchWidget(id, { background: normalized });
                        }
                        setHexDrafts((d) => {
                          const copy = { ...d };
                          delete copy[id];
                          return copy;
                        });
                      }}
                      aria-label={`${WIDGET_LABELS[id]} background hex`}
                      placeholder="#0e1116"
                    />
                  </div>
                </div>
                <div className="overlay-control-row">
                  <span className="settings-field-label">Transparency</span>
                  <div className="overlay-control-end is-slider">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={w.opacity}
                      onChange={(e) =>
                        void patchWidget(id, {
                          opacity: Number(e.target.value),
                        })
                      }
                      aria-label={`${WIDGET_LABELS[id]} transparency`}
                    />
                    <span className="muted overlay-opacity-val">
                      {w.opacity}%
                    </span>
                  </div>
                </div>
                <div className="form-row settings-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void resetWidgetStyle(id)}
                  >
                    Reset style
                  </button>
                </div>
                {id === "build" ? (
                  <>
                    <div className="overlay-control-row">
                      <span className="settings-field-label">Layout</span>
                      <div className="overlay-control-end">
                        <select
                          value={
                            w.layout === "vertical" ? "vertical" : "horizontal"
                          }
                          onChange={(e) =>
                            void patchWidget(id, {
                              layout: e.target.value as OverlayBuildLayout,
                            })
                          }
                          aria-label="Build layout"
                        >
                          <option value="horizontal">Horizontal</option>
                          <option value="vertical">Vertical</option>
                        </select>
                      </div>
                    </div>
                    <div className="overlay-control-row">
                      <span className="settings-field-label">Alternatives</span>
                      <div className="overlay-control-end">
                        <Toggle
                          checked={w.showAlternatives !== false}
                          onChange={(v) =>
                            void patchWidget(id, { showAlternatives: v })
                          }
                          aria-label="Show alternatives"
                        />
                      </div>
                    </div>
                  </>
                ) : null}
                {id === "gold" || id === "stacks" ? (
                  <div className="overlay-control-row">
                    <span className="settings-field-label">Font size</span>
                    <div className="overlay-control-end is-slider">
                      <input
                        type="range"
                        min={10}
                        max={28}
                        value={w.fontSize ?? 16}
                        onChange={(e) =>
                          void patchWidget(id, {
                            fontSize: Number(e.target.value),
                          })
                        }
                        aria-label={`${WIDGET_LABELS[id]} font size`}
                      />
                      <span className="muted overlay-opacity-val">
                        {w.fontSize ?? 16}px
                      </span>
                    </div>
                  </div>
                ) : null}
                {id === "stacks" ? (
                  <p className="muted settings-inline-note">
                    Only appears in-game on Veigar, Senna, Thresh, Sion, Swain,
                    Cho&apos;Gath, Kindred, Bel&apos;Veth, Smolder, Aurelion Sol,
                    Nasus, and Bard.
                  </p>
                ) : null}
              </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
