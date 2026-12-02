use regex::Regex;
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct LcuCredentials {
    pub port: u16,
    pub password: String,
    pub protocol: String,
    #[allow(dead_code)]
    pub pid: u32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct WinProcess {
    command_line: Option<String>,
}

pub fn discover_credentials(custom_install_path: &str) -> Result<LcuCredentials, String> {
    if let Ok(creds) = read_lockfile_from_paths(custom_install_path) {
        return Ok(creds);
    }

    #[cfg(windows)]
    {
        if let Ok(creds) = discover_via_wmi() {
            return Ok(creds);
        }
    }

    Err("League Client lockfile not found. Is the League client running?".into())
}

fn read_lockfile_from_paths(custom_install_path: &str) -> Result<LcuCredentials, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if !custom_install_path.trim().is_empty() {
        let base = PathBuf::from(custom_install_path.trim());
        candidates.push(base.join("lockfile"));
        candidates.push(base.join("League of Legends").join("lockfile"));
    }

    candidates.push(PathBuf::from(r"C:\Riot Games\League of Legends\lockfile"));
    candidates.push(PathBuf::from(r"D:\Riot Games\League of Legends\lockfile"));
    candidates.push(PathBuf::from(r"E:\Riot Games\League of Legends\lockfile"));

    if let Some(home) = dirs::home_dir() {
        candidates.push(
            home.join("Riot Games")
                .join("League of Legends")
                .join("lockfile"),
        );
    }

    for path in candidates {
        if path.exists() {
            return parse_lockfile(&path);
        }
    }

    Err("lockfile not found in known paths".into())
}

pub fn parse_lockfile(path: &Path) -> Result<LcuCredentials, String> {
    let content = fs::read_to_string(path).map_err(|e| format!("read lockfile: {e}"))?;
    let parts: Vec<&str> = content.trim().split(':').collect();
    if parts.len() < 5 {
        return Err(format!("invalid lockfile format: {}", path.display()));
    }

    let pid: u32 = parts[1]
        .parse()
        .map_err(|_| "invalid pid in lockfile".to_string())?;
    let port: u16 = parts[2]
        .parse()
        .map_err(|_| "invalid port in lockfile".to_string())?;
    let password = parts[3].to_string();
    let protocol = parts[4].to_string();

    Ok(LcuCredentials {
        port,
        password,
        protocol,
        pid,
    })
}

#[cfg(windows)]
fn discover_via_wmi() -> Result<LcuCredentials, String> {
    let com = wmi::COMLibrary::new().map_err(|e| format!("WMI COM init: {e}"))?;
    let wmi_con = wmi::WMIConnection::new(com).map_err(|e| format!("WMI connect: {e}"))?;

    let results: Vec<WinProcess> = wmi_con
        .raw_query("SELECT CommandLine FROM Win32_Process WHERE Name = 'LeagueClientUx.exe'")
        .map_err(|e| format!("WMI query: {e}"))?;

    let cmdline = results
        .into_iter()
        .find_map(|p| p.command_line)
        .ok_or_else(|| "LeagueClientUx.exe process not found".to_string())?;

    parse_cmdline_credentials(&cmdline)
}

fn parse_cmdline_credentials(cmdline: &str) -> Result<LcuCredentials, String> {
    let port_re = Regex::new(r"--app-port=(\d+)").map_err(|e| e.to_string())?;
    let token_re = Regex::new(r#"--remoting-auth-token=([^\s"]+)"#).map_err(|e| e.to_string())?;

    let port: u16 = port_re
        .captures(cmdline)
        .and_then(|c| c.get(1))
        .ok_or_else(|| "missing --app-port".to_string())?
        .as_str()
        .parse()
        .map_err(|_| "invalid --app-port".to_string())?;

    let password = token_re
        .captures(cmdline)
        .and_then(|c| c.get(1))
        .ok_or_else(|| "missing --remoting-auth-token".to_string())?
        .as_str()
        .to_string();

    Ok(LcuCredentials {
        port,
        password,
        protocol: "https".into(),
        pid: 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cmdline() {
        let cmd = r#""C:\Riot Games\League of Legends\LeagueClientUx.exe" "--app-port=12345" "--remoting-auth-token=abcXYZ==""#;
        let creds = parse_cmdline_credentials(cmd).unwrap();
        assert_eq!(creds.port, 12345);
        assert_eq!(creds.password, "abcXYZ==");
    }
}
