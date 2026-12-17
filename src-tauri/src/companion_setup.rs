//! User-triggered repair of the existing companion dependencies in an isolated environment.
use std::path::PathBuf;
use tauri::Manager;
use tokio::process::Command;

pub fn managed_python(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("companion-runtime/Scripts/python.exe"))
}

pub fn script(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    if cfg!(debug_assertions) {
        return Ok(root.join("scripts").join(name));
    }
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    [
        resources.join("scripts").join(name),
        resources.join("_up_/scripts").join(name),
    ]
    .into_iter()
    .find(|path| path.is_file())
    .ok_or_else(|| "Companion files are missing. Repair the FRIDAY installation.".into())
}

async fn checked(mut command: Command, seconds: u64, label: &str) -> Result<(), String> {
    command.kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let output = tokio::time::timeout(std::time::Duration::from_secs(seconds), command.output())
        .await
        .map_err(|_| format!("{label} timed out. Check your connection and retry."))?
        .map_err(|error| format!("{label} could not start: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    let details: String = String::from_utf8_lossy(&output.stderr)
        .chars()
        .take(2000)
        .collect();
    Err(format!("{label} failed. {details}"))
}

#[tauri::command]
pub async fn prepare_companion(
    app: tauri::AppHandle,
    manager: tauri::State<'_, crate::companion::CompanionManager>,
) -> Result<(), String> {
    let _guard = manager.setup.lock().await;
    let target = managed_python(&app)?;
    let environment = target
        .parent()
        .and_then(|path| path.parent())
        .ok_or("Invalid companion runtime location")?;
    if !target.is_file() {
        let python = crate::voice::discovery::python_runtime().map_err(|_| "Python is required for the companion. Install Python 3.11 or newer, then retry setup.".to_string())?;
        let mut create = Command::new(python);
        create.args(["-m", "venv"]).arg(environment);
        checked(create, 90, "Companion environment setup").await?;
    }
    let mut install = Command::new(&target);
    install
        .args([
            "-m",
            "pip",
            "install",
            "--disable-pip-version-check",
            "--no-input",
            "-r",
        ])
        .arg(script(&app, "companion-requirements.txt")?);
    checked(install, 300, "Companion package setup").await?;
    let mut verify = Command::new(target);
    verify.args(["-c", "import fastapi, uvicorn, websockets, psutil, PIL"]);
    checked(verify, 30, "Companion package verification").await
}
