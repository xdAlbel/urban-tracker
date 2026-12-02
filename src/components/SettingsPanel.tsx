import { useEffect, useState } from "react";
import { PLATFORM_REGIONS, ROUTINGS } from "../lib/regions";
import { api } from "../lib/tauri";
import type { AppSettings } from "../lib/types";
import { urbanClearAllAwards, urbanSeedBadges } from "../lib/urbanApi";
import { OverlaySettingsPanel } from "./OverlaySettingsPanel";

type Props = {
  settings: AppSettings;
  onSettingsChange: (next: AppSettings) => void;
};

export function SettingsPanel({ settings, onSettingsChange }: Props) {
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
        <h2>Settings</h2>
        <button type="button" onClick={save}>
          Save
        </button>
      </header>

      {error && <p className="error">{error}</p>}
      {saved && <p className="ok-msg">Settings saved.</p>}

      <div className="settings-layout">
        <section
          className="settings-category"
          aria-labelledby="settings-connections"
        >
          <div className="settings-category-head">
            <h3 id="settings-connections">APIs &amp; Client</h3>
          </div>

          <div className="settings-groups">
            <div className="settings-group">
              <h4 className="settings-group-title">Riot</h4>
              <div className="settings-fields">
                <label>
                  API key
                  <input
                    type="password"
                    value={draft.riotApiKey}
                    onChange={(e) => update("riotApiKey", e.target.value)}
                    placeholder="RGAPI-…"
                    autoComplete="off"
                  />
                </label>
                <div className="form-row">
                  <label>
                    Platform region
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
                  <label>
                    Routing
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
                <label>
                  Base URL
                  <input
                    type="url"
                    value={draft.urbanApiBaseUrl}
                    onChange={(e) => update("urbanApiBaseUrl", e.target.value)}
                    placeholder="https://urbanstats.lol"
                    autoComplete="off"
                  />
                </label>
                <label>
                  API key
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
                            ? `Clear incomplete — ${left} badge rows still remain. Restart Urban API and try again.`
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
              <h4 className="settings-group-title">Champ select</h4>
              <div className="settings-fields">
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.autoImportRunes)}
                    onChange={(e) => {
                      const next = {
                        ...draft,
                        autoImportRunes: e.target.checked,
                      };
                      setDraft(next);
                      setSaved(false);
                      onSettingsChange(next);
                    }}
                  />
                  Auto-import top rune page on hover / pick
                </label>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.autoImportSummoners)}
                    onChange={(e) => {
                      const next = {
                        ...draft,
                        autoImportSummoners: e.target.checked,
                      };
                      setDraft(next);
                      setSaved(false);
                      onSettingsChange(next);
                    }}
                  />
                  Auto-import top summoner spells on hover / pick
                </label>
                <p className="muted">
                  You can always click a suggestion to import manually.
                </p>
              </div>
            </div>

            <div className="settings-group">
              <h4 className="settings-group-title">Client</h4>
              <div className="settings-fields">
                <label>
                  Live Client poll interval (ms)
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
                <label>
                  League install path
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
