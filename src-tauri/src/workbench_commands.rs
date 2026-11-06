use std::io::Read;

/// Read-only previews are bounded; large or binary files never enter the text editor.
#[tauri::command]
pub fn workbench_read_bytes(path: String) -> Result<Vec<u8>, String> {
    let file = std::fs::File::open(&path).map_err(|e| format!("Cannot open file: {e}"))?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() { return Err("Select a file.".into()); }
    let mut bytes = Vec::new();
    file.take(16 * 1024 * 1024 + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() > 16 * 1024 * 1024 { return Err("Preview supports files up to 16 MB.".into()); }
    Ok(bytes)
}

#[tauri::command]
pub async fn workbench_choose_files() -> Result<Vec<String>, String> {
    #[cfg(windows)]
    {
        let script = "Add-Type -AssemblyName System.Windows.Forms; $picker = New-Object System.Windows.Forms.OpenFileDialog; $picker.Multiselect = $true; try { if ($picker.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -Compress -InputObject @($picker.FileNames) } else { '[]' } } finally { $picker.Dispose() }";
        let output = tokio::process::Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Sta", "-Command", script]).creation_flags(0x08000000).output().await.map_err(|e| e.to_string())?;
        if !output.status.success() { return Err("The file picker could not open. Drop a file into the workspace instead.".into()); }
        serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    Err("File selection requires the Windows app.".into())
}
