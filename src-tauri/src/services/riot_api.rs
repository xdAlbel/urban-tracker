use serde_json::Value;

fn platform_host(region: &str) -> String {
    format!("https://{region}.api.riotgames.com")
}

fn regional_host(routing: &str) -> String {
    format!("https://{routing}.api.riotgames.com")
}

async fn get(http: &reqwest::Client, api_key: &str, url: &str) -> Result<Value, String> {
    if api_key.trim().is_empty() {
        return Err("Riot API key is not set. Add it in Settings.".into());
    }

    let res = http
        .get(url)
        .header("X-Riot-Token", api_key.trim())
        .send()
        .await
        .map_err(|e| format!("Riot API: {e}"))?;

    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if !status.is_success() {
        let lower = text.to_lowercase();
        if lower.contains("failed to decrypt") || status.as_u16() == 403 {
            return Err(
                "Riot API rejected the request (invalid/expired API key, or wrong region/routing). Update your key in Settings — personal keys expire every 24h."
                    .into(),
            );
        }
        return Err(format!("Riot API HTTP {status}: {text}"));
    }

    serde_json::from_str(&text).map_err(|e| format!("Riot API parse: {e}"))
}

/// Riot Account-V1 by riot id (gameName + tagLine)
pub async fn account_by_riot_id(
    http: &reqwest::Client,
    api_key: &str,
    routing: &str,
    game_name: &str,
    tag_line: &str,
) -> Result<Value, String> {
    let encoded_name = urlencoding(game_name);
    let encoded_tag = urlencoding(tag_line);
    let url = format!(
        "{}/riot/account/v1/accounts/by-riot-id/{encoded_name}/{encoded_tag}",
        regional_host(routing)
    );
    get(http, api_key, &url).await
}

/// Riot Account-V1 by puuid (returns gameName + tagLine)
pub async fn account_by_puuid(
    http: &reqwest::Client,
    api_key: &str,
    routing: &str,
    puuid: &str,
) -> Result<Value, String> {
    let url = format!(
        "{}/riot/account/v1/accounts/by-puuid/{puuid}",
        regional_host(routing)
    );
    get(http, api_key, &url).await
}

pub async fn summoner_by_puuid(
    http: &reqwest::Client,
    api_key: &str,
    region: &str,
    puuid: &str,
) -> Result<Value, String> {
    let url = format!(
        "{}/lol/summoner/v4/summoners/by-puuid/{puuid}",
        platform_host(region)
    );
    get(http, api_key, &url).await
}

pub async fn ranked_by_puuid(
    http: &reqwest::Client,
    api_key: &str,
    region: &str,
    puuid: &str,
) -> Result<Value, String> {
    let url = format!(
        "{}/lol/league/v4/entries/by-puuid/{puuid}",
        platform_host(region)
    );
    get(http, api_key, &url).await
}

pub async fn match_ids_by_puuid(
    http: &reqwest::Client,
    api_key: &str,
    routing: &str,
    puuid: &str,
    count: u32,
) -> Result<Value, String> {
    let url = format!(
        "{}/lol/match/v5/matches/by-puuid/{puuid}/ids?start=0&count={count}",
        regional_host(routing)
    );
    get(http, api_key, &url).await
}

pub async fn match_by_id(
    http: &reqwest::Client,
    api_key: &str,
    routing: &str,
    match_id: &str,
) -> Result<Value, String> {
    let url = format!("{}/lol/match/v5/matches/{match_id}", regional_host(routing));
    get(http, api_key, &url).await
}

pub async fn match_timeline_by_id(
    http: &reqwest::Client,
    api_key: &str,
    routing: &str,
    match_id: &str,
) -> Result<Value, String> {
    let url = format!(
        "{}/lol/match/v5/matches/{match_id}/timeline",
        regional_host(routing)
    );
    get(http, api_key, &url).await
}

pub async fn champion_masteries_by_puuid(
    http: &reqwest::Client,
    api_key: &str,
    region: &str,
    puuid: &str,
) -> Result<Value, String> {
    let url = format!(
        "{}/lol/champion-mastery/v4/champion-masteries/by-puuid/{puuid}",
        platform_host(region)
    );
    get(http, api_key, &url).await
}

/// Percent-encode for URL *path* segments.
/// Do not use form encoding: it leaves `+` as `+`, which Riot treats as space
/// (breaks names like `Balkan+VIP`).
fn urlencoding(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                use std::fmt::Write;
                let _ = write!(out, "%{b:02X}");
            }
        }
    }
    out
}
