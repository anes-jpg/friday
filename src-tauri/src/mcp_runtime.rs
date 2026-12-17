//! Read-only runtime discovery. Saving a recipe never downloads or runs a package.
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Runtime {
    pub(crate) kind: String,
    pub(crate) program: String,
    pub(crate) package_runner: Option<String>,
}

fn first_executable(directories: &[PathBuf], name: &str) -> Option<PathBuf> {
    directories
        .iter()
        .filter(|directory| directory.is_absolute())
        .find_map(|directory| {
            let path = directory.join(name);
            path.is_file().then(|| path.canonicalize().ok()).flatten()
        })
}

fn node_runner(program: &Path) -> Option<PathBuf> {
    let directory = program.parent()?;
    let script = directory.join("node_modules/npm/bin/npm-cli.js");
    script
        .is_file()
        .then(|| script.canonicalize().ok())
        .flatten()
}

fn discover(directories: &[PathBuf]) -> Vec<Runtime> {
    [("npm", "node.exe"), ("pypi", "uv.exe")]
        .into_iter()
        .filter_map(|(kind, name)| {
            let program = first_executable(directories, name)?;
            let runner = if kind == "npm" {
                node_runner(&program)
            } else {
                None
            };
            Some(Runtime {
                kind: kind.into(),
                program: program.to_string_lossy().into_owned(),
                package_runner: runner.map(|p| p.to_string_lossy().into_owned()),
            })
        })
        .collect()
}

#[tauri::command]
pub async fn mcp_runtime_inventory() -> Result<Vec<Runtime>, String> {
    tokio::task::spawn_blocking(|| {
        let mut directories: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|paths| std::env::split_paths(&paths).collect())
            .unwrap_or_default();
        if let Some(program_files) = std::env::var_os("ProgramFiles") {
            directories.push(PathBuf::from(program_files).join("nodejs"));
        }
        if let Some(profile) = std::env::var_os("USERPROFILE") {
            directories.push(PathBuf::from(profile).join(".local/bin"));
        }
        discover(&directories)
    })
    .await
    .map_err(|_| "Runtime discovery was interrupted".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn discovers_exact_executables_without_running_them() {
        let root = std::env::temp_dir().join(format!("friday-runtime-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("node_modules/npm/bin")).unwrap();
        std::fs::write(root.join("node.exe"), "not executed").unwrap();
        std::fs::write(root.join("uv.exe"), "not executed").unwrap();
        std::fs::write(root.join("node_modules/npm/bin/npm-cli.js"), "not executed").unwrap();
        let found = discover(&[root.clone()]);
        assert_eq!(found.len(), 2);
        assert!(found[0]
            .package_runner
            .as_ref()
            .unwrap()
            .ends_with("npm-cli.js"));
        assert!(discover(&[PathBuf::from("relative")]).is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }
}
