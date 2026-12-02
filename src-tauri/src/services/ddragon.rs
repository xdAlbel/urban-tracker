use serde_json::Value;

const VERSIONS_URL: &str = "https://ddragon.leagueoflegends.com/api/versions.json";

pub async fn fetch_latest_version(http: &reqwest::Client) -> Result<String, String> {
    let res = http
        .get(VERSIONS_URL)
        .send()
        .await
        .map_err(|e| format!("Data Dragon versions: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("Data Dragon versions: HTTP {}", res.status()));
    }

    let versions: Vec<String> = res
        .json()
        .await
        .map_err(|e| format!("Data Dragon versions parse: {e}"))?;

    versions
        .into_iter()
        .next()
        .ok_or_else(|| "Data Dragon returned empty versions list".into())
}

pub fn cdn_base(version: &str) -> String {
    format!("https://ddragon.leagueoflegends.com/cdn/{version}")
}

pub async fn fetch_champion_list(http: &reqwest::Client, version: &str) -> Result<Value, String> {
    let url = format!("{}/data/en_US/champion.json", cdn_base(version));
    let res = http
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("champion.json: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("champion.json: HTTP {}", res.status()));
    }
    res.json()
        .await
        .map_err(|e| format!("champion.json parse: {e}"))
}
