//! Real Windows Start-menu discovery. Inventory never installs or starts an app.
use serde::{Deserialize, Serialize};
use std::time::Duration;

const MAX_APPS: usize = 4096;
const MAX_OUTPUT: usize = 2_000_000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopApp {
    pub name: String,
    pub app_id: String,
}

#[derive(Debug, Deserialize)]
struct StartApp {
    #[serde(rename = "Name")]
    name: String,
    #[serde(rename = "AppID")]
    app_id: String,
}

fn parse_inventory(bytes: &[u8]) -> Result<Vec<DesktopApp>, String> {
    if bytes.len() > MAX_OUTPUT {
        return Err("Windows app inventory exceeds the size limit".into());
    }
    let rows: Vec<StartApp> =
        serde_json::from_slice(bytes).map_err(|_| "Windows returned an invalid app inventory")?;
    if rows.len() > MAX_APPS {
        return Err("Windows app inventory exceeds the app limit".into());
    }
    let mut apps = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in rows {
        if row.name.trim().is_empty() || row.name.len() > 512 || !valid_app_id(&row.app_id) {
            continue;
        }
        if seen.insert(row.app_id.to_lowercase()) {
            apps.push(DesktopApp {
                name: row.name,
                app_id: row.app_id,
            });
        }
    }
    apps.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.app_id.cmp(&b.app_id))
    });
    Ok(apps)
}

fn valid_app_id(id: &str) -> bool {
    !id.trim().is_empty() && id.len() <= 2048 && !id.chars().any(char::is_control)
}

#[cfg(target_os = "windows")]
async fn inventory() -> Result<Vec<DesktopApp>, String> {
    let mut command = tokio::process::Command::new("powershell.exe");
    command.args(["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); ConvertTo-Json -InputObject @(Get-StartApps | Select-Object Name,AppID) -Compress"]);
    command.creation_flags(0x08000000);
    command.kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(15), command.output())
        .await
        .map_err(|_| "Windows app discovery timed out")?
        .map_err(|_| "Could not read the Windows Start-menu app inventory")?;
    if !output.status.success() {
        return Err("Windows could not enumerate Start-menu apps".into());
    }
    parse_inventory(&output.stdout)
}

#[cfg(not(target_os = "windows"))]
async fn inventory() -> Result<Vec<DesktopApp>, String> {
    Err("Installed app discovery requires Windows".into())
}

#[tauri::command]
pub async fn desktop_app_inventory() -> Result<Vec<DesktopApp>, String> {
    inventory().await
}

/// Called only through the owned, reviewed app.open tool. Recheck membership at execution.
pub async fn open_app(id: &str) -> Result<serde_json::Value, String> {
    if !valid_app_id(id) {
        return Err("Choose a valid discovered Windows app".into());
    }
    let app = inventory()
        .await?
        .into_iter()
        .find(|app| app.app_id == id)
        .ok_or("This app is no longer in the Windows Start menu; refresh the app list")?;
    #[cfg(target_os = "windows")]
    {
        // AppID is data to Explorer, never PowerShell or cmd source text.
        let mut command = tokio::process::Command::new("explorer.exe");
        command.arg(format!("shell:AppsFolder\\{}", app.app_id));
        command.creation_flags(0x08000000);
        command
            .spawn()
            .map_err(|_| "Windows could not dispatch the app open request")?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Opening installed apps requires Windows".into());
    }
    #[cfg(target_os = "windows")]
    Ok(
        serde_json::json!({"status":"dispatched","name":app.name,"appId":app.app_id,"message":"Windows accepted the open request. App readiness has not been verified."}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inventory_preserves_real_identifiers_and_has_no_examples() {
        let apps = parse_inventory(br#"[{"Name":"Zulu","AppID":"Publisher.Package!App"},{"Name":"Editor","AppID":"C:\\Apps\\Editor.exe"},{"Name":"Duplicate","AppID":"publisher.package!app"}]"#).unwrap();
        assert_eq!(apps.len(), 2);
        assert_eq!(apps[0].app_id, "C:\\Apps\\Editor.exe");
        assert!(parse_inventory(b"[]").unwrap().is_empty());
    }
    #[test]
    fn malformed_and_oversized_inventory_is_rejected() {
        assert!(parse_inventory(b"{}").is_err());
        assert!(parse_inventory(&vec![b' '; MAX_OUTPUT + 1]).is_err());
        assert!(!valid_app_id("bad\nargument"));
        assert!(!valid_app_id(""));
    }
    #[cfg(target_os = "windows")]
    #[tokio::test]
    async fn actual_windows_inventory_is_read_only_and_unknown_apps_cannot_open() {
        let apps = inventory().await.expect("Real Windows inventory");
        assert!(apps
            .iter()
            .all(|app| valid_app_id(&app.app_id) && !app.name.is_empty()));
        assert!(open_app("FRIDAY.nonexistent.test.app!NeverLaunch")
            .await
            .is_err());
    }
}
