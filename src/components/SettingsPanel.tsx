import { useEffect, useState } from "react";
import { Cable, Swords, MonitorSmartphone } from "lucide-react";
import { PLATFORM_REGIONS, ROUTINGS } from "../lib/regions";
import { api } from "../lib/tauri";
import type { AppSettings } from "../lib/types";
import { urbanClearAllAwards, urbanSeedBadges } from "../lib/urbanApi";
import { OverlaySettingsPanel } from "./OverlaySettingsPanel";
import { Toggle } from "./Toggle";

type Props = {
  settings: AppSettings;
  patch: string | null;
  onSettingsChange: (next: AppSettings) => void;
};

export function SettingsPanel({ settings, patch, onSettingsChange }: Props) {
  const [draft, setDraft] = useState(settings);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seedMsg, setSeedMsg] = useState<string | null>(null);

  function update<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
    setSaved(false);
  }

  function patchLive<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    const next = { ...draft, [key]: value };
    setDraft(next);
    setSaved(false);
    onSettingsChange(next);
  }

  async function save() {
    setError(null);
    try {
      const next = await api.saveSettings(draft);
      onSettingsChange(next);
      setDraft(next);
      setSaved(true);
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="settings-page">
      <header className="settings-header">
        <div className="settings-header-titles">
          <h2>Settings</h2>
          {patch ? (
            <p className="settings-patch muted">Patch {patch}</p>
          ) : (
            <p className="settings-patch muted">Patch -</p>
          )}
        </div>
        <button type="button" onClick={save}>
          Save
        </button>
      </header>

      {error && <p className="error">{error}</p>}
      {saved && <p className="ok-msg">Settings saved.</p>}

      <div className="settings-stack">
        <section
          className="settings-category"
          aria-labelledby="settings-connections"
        >
          <div className="settings-category-head">
            <span className="settings-category-icon" aria-hidden>
              <Cable size={18} strokeWidth={1.75} />
            </span>
            <div>
              <h3 id="settings-connections">APIs &amp; Client</h3>
              <p className="muted">Riot, Urban, and League client connection</p>
            </div>
          </div>

          <div className="settings-groups">
            <div className="settings-group">
              <h4 className="settings-group-title">Riot</h4>
              <div className="settings-fields">
                <label className="settings-field">
                  <span className="settings-field-label">API key</span>
                  <input
                    type="password"
                    value={draft.riotApiKey}
                    onChange={(e) => update("riotApiKey", e.target.value)}
                    placeholder="RGAPI-…"
                    autoComplete="off"
                  />
                </label>
                <div className="form-row">
                  <label className="settings-field">
                    <span className="settings-field-label">Platform region</span>
                    <select
                      value={draft.region}
                      onChange={(e) => update("region", e.target.value)}
                    >
                      {PLATFORM_REGIONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="settings-field">
                    <span className="settings-field-label">Routing</span>
                    <select
                      value={draft.routing}
                      onChange={(e) => update("routing", e.target.value)}
                    >
                      {ROUTINGS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            </div>

            <div className="settings-group">
              <h4 className="settings-group-title">Urban</h4>
              <div className="settings-fields">
                <label className="settings-field">
                  <span className="settings-field-label">Base URL</span>
                  <input
                    type="url"
                    value={draft.urbanApiBaseUrl}
                    onChange={(e) => update("urbanApiBaseUrl", e.target.value)}
                    placeholder="https://urbanstats.lol"
                    autoComplete="off"
                  />
                </label>
                <label className="settings-field">
                  <span className="settings-field-label">API key</span>
                  <input
                    type="password"
                    value={draft.urbanApiKey}
                    onChange={(e) => update("urbanApiKey", e.target.value)}
                    placeholder="x-api-key"
                    autoComplete="off"
                  />
                </label>
                <div className="form-row settings-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={!draft.urbanApiBaseUrl || !draft.urbanApiKey}
                    onClick={async () => {
                      setSeedMsg(null);
                      setError(null);
                      try {
                        await urbanSeedBadges(
                          draft.urbanApiBaseUrl,
                          draft.urbanApiKey,
                        );
                        setSeedMsg("Badge catalog seeded.");
                      } catch (e) {
                        setError(String(e));
                      }
                    }}
                  >
                    Seed badge catalog
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!draft.urbanApiBaseUrl || !draft.urbanApiKey}
                    onClick={async () => {
                      setSeedMsg(null);
                      setError(null);
                      if (
                        !window.confirm(
                          "Clear ALL earned badges for every player? Matches will be re-evaluated on next history load.",
                        )
                      ) {
                        return;
                      }
                      try {
                        const result = await urbanClearAllAwards(
                          draft.urbanApiBaseUrl,
                          draft.urbanApiKey,
                        );
                        const left =
                          (result.remainingMatchBadges ?? 0) +
                          (result.remainingBadgeRanks ?? 0);
                        setSeedMsg(
                          left > 0
                            ? `Clear incomplete - ${left} badge rows still remain. Restart Urban API and try again.`
                            : `Cleared all badge data (awards ${result.deletedMatchBadges ?? 0}, ranks ${result.deletedBadgeRanks ?? 0}).`,
                        );
                      } catch (e) {
                        setError(String(e));
                      }
                    }}
                  >
                    Clear all badges
                  </button>
                </div>
                {seedMsg && <p className="ok-msg">{seedMsg}</p>}
              </div>
            </div>

            <div className="settings-group">
              <h4 className="settings-group-title">
                <MonitorSmartphone size={15} strokeWidth={1.75} aria-hidden />
                Client
              </h4>
              <div className="settings-fields">
                <label className="settings-field">
                  <span className="settings-field-label">
                    Live Client poll interval (ms)
                  </span>
                  <input
                    type="number"
                    min={250}
                    step={50}
                    value={draft.livePollMs}
                    onChange={(e) =>
                      update("livePollMs", Number(e.target.value) || 750)
                    }
                  />
                </label>
                <label className="settings-field">
                  <span className="settings-field-label">League install path</span>
                  <input
                    type="text"
                    value={draft.leagueInstallPath}
                    onChange={(e) =>
                      update("leagueInstallPath", e.target.value)
                    }
                    placeholder="C:\Riot Games\League of Legends"
                  />
                </label>
              </div>
            </div>
          </div>
        </section>

        <section
          className="settings-category"
          aria-labelledby="settings-champ-select"
        >
          <div className="settings-category-head">
            <span className="settings-category-icon" aria-hidden>
              <Swords size={18} strokeWidth={1.75} />
            </span>
            <div>
              <h3 id="settings-champ-select">Champ select</h3>
              <p className="muted">
                Auto-import suggestions - you can still click to import manually
              </p>
            </div>
          </div>
          <div className="settings-fields">
            <div className="settings-toggle-row">
              <div className="settings-toggle-copy">
                <span className="settings-field-label">Auto-import runes</span>
                <span className="muted">
                  Apply the top rune page on hover / pick
                </span>
              </div>
              <Toggle
                checked={Boolean(draft.autoImportRunes)}
                onChange={(v) => patchLive("autoImportRunes", v)}
                aria-label="Auto-import runes"
              />
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-copy">
                <span className="settings-field-label">
                  Auto-import summoner spells
                </span>
                <span className="muted">
                  Apply the top summoners on hover / pick
                </span>
              </div>
              <Toggle
                checked={Boolean(draft.autoImportSummoners)}
                onChange={(v) => patchLive("autoImportSummoners", v)}
                aria-label="Auto-import summoner spells"
              />
            </div>
          </div>
        </section>

        <OverlaySettingsPanel
          settings={draft}
          onSettingsChange={(next) => {
            setDraft(next);
            setSaved(false);
            onSettingsChange(next);
          }}
        />
      </div>
    </div>
  );
}
