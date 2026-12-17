//! Packaged speech resources. Companion Python discovery remains independent.
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

const REPAIR: &str = "Local speech files are missing. Repair FRIDAY using an installer containing the speech runtime.";

#[derive(Debug)]
pub struct SpeechRuntime {
    pub python: PathBuf,
    pub bundle: Option<PathBuf>,
}

#[derive(Serialize)]
pub struct RuntimeStatus {
    pub available: bool,
    pub source: String,
    pub error: Option<String>,
}

pub fn resource_candidates(
    resources: Option<&Path>,
    relative: &str,
    development: bool,
) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(root) = resources {
        paths.push(root.join(relative));
        paths.push(root.join("_up_").join(relative));
    }
    if development {
        paths.push(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join(relative),
        );
    }
    paths
}

fn bundled_runtime(root: &Path) -> Result<SpeechRuntime, String> {
    for name in [
        "manifest.json",
        "python/python.exe",
        "python/python312._pth",
        "whistle/whistle.cact",
        "whistle/libneedle.dll",
        "models/piper/en_GB-alba-medium.onnx",
        "models/piper/en_GB-alba-medium.onnx.json",
        "models/piper/en_US-amy-medium.onnx",
        "models/piper/en_US-amy-medium.onnx.json",
    ] {
        if !root.join(name).is_file() {
            return Err(format!("{REPAIR} Missing {name}."));
        }
    }
    let manifest: serde_json::Value = serde_json::from_slice(
        &std::fs::read(root.join("manifest.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|_| "Speech runtime manifest is damaged. Repair the installation.".to_string())?;
    if manifest["schemaVersion"] != 1 || manifest["pythonAbi"] != "3.12" {
        return Err("Speech runtime version is incompatible. Repair the installation.".into());
    }
    Ok(SpeechRuntime {
        python: root.join("python/python.exe"),
        bundle: Some(root.into()),
    })
}

fn resolve(
    resources: Option<&Path>,
    override_python: Option<PathBuf>,
    development: bool,
) -> Result<SpeechRuntime, String> {
    if let Some(python) = override_python {
        if !python.is_file() {
            return Err("FRIDAY_PYTHON does not point to an installed Python executable".into());
        }
        // An explicit interpreter may use the bundled models even in release.
        let bundle = resource_candidates(resources, "resources/speech", development)
            .into_iter()
            .find(|p| p.is_dir());
        if let Some(root) = bundle.as_ref() {
            bundled_runtime(root)?;
        }
        return Ok(SpeechRuntime { python, bundle });
    }
    for root in resource_candidates(resources, "resources/speech", development) {
        if root.exists() {
            return bundled_runtime(&root);
        }
    }
    if development {
        return Ok(SpeechRuntime {
            python: super::discovery::python_runtime()?,
            bundle: None,
        });
    }
    Err(REPAIR.into())
}

pub fn discover(resources: Option<&Path>) -> Result<SpeechRuntime, String> {
    resolve(
        resources,
        std::env::var_os("FRIDAY_PYTHON").map(PathBuf::from),
        cfg!(debug_assertions),
    )
}

pub fn status(resources: Option<&Path>) -> RuntimeStatus {
    match discover(resources) {
        Ok(runtime) => RuntimeStatus {
            available: true,
            source: if std::env::var_os("FRIDAY_PYTHON").is_some() || runtime.bundle.is_none() {
                "external"
            } else {
                "bundled"
            }
            .into(),
            error: None,
        },
        Err(error) => RuntimeStatus {
            available: false,
            source: "missing".into(),
            error: Some(error),
        },
    }
}

impl SpeechRuntime {
    pub fn command(&self, script: &Path) -> Command {
        let mut command = Command::new(&self.python);
        command
            .args(["-B", "-u"])
            .arg(script)
            .env("NEEDLE_TELEMETRY", "0")
            .env("HF_HUB_OFFLINE", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONNOUSERSITE", "1");
        if let Some(root) = &self.bundle {
            command
                .env("NEEDLE3_LIB_PATH", root.join("whistle/libneedle.dll"))
                .env("NEEDLE_WHISTLE_WEIGHTS", root.join("whistle/whistle.cact"))
                .env("FRIDAY_PIPER_MODELS", root.join("models/piper"));
        }
        if let Some(directory) = script.parent() {
            command.current_dir(directory);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        command
    }
}

pub fn piper_script(resources: Option<&Path>) -> Result<PathBuf, String> {
    resource_candidates(resources, "scripts/piper_server.py", cfg!(debug_assertions))
        .into_iter()
        .find(|path| path.is_file())
        .ok_or_else(|| "Piper service script is missing. Repair the FRIDAY installation.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn scratch() -> PathBuf {
        let path = std::env::temp_dir().join(format!("friday-speech-{}", uuid::Uuid::now_v7()));
        std::fs::create_dir_all(&path).expect("scratch");
        path
    }
    fn fixture(root: &Path) -> PathBuf {
        let bundle = root.join("_up_/resources/speech");
        for name in [
            "python/python.exe",
            "python/python312._pth",
            "whistle/whistle.cact",
            "whistle/libneedle.dll",
            "models/piper/en_GB-alba-medium.onnx",
            "models/piper/en_GB-alba-medium.onnx.json",
            "models/piper/en_US-amy-medium.onnx",
            "models/piper/en_US-amy-medium.onnx.json",
        ] {
            let file = bundle.join(name);
            std::fs::create_dir_all(file.parent().expect("parent")).expect("mkdir");
            std::fs::write(file, b"fixture").expect("write");
        }
        std::fs::write(
            bundle.join("manifest.json"),
            r#"{"schemaVersion":1,"pythonAbi":"3.12"}"#,
        )
        .expect("manifest");
        bundle
    }
    #[test]
    fn packaged_release_does_not_need_system_python() {
        let root = scratch();
        let bundle = fixture(&root);
        let found = resolve(Some(&root), None, false).expect("bundled runtime");
        assert_eq!(found.python, bundle.join("python/python.exe"));
        let command = found.command(&root.join("stt.py"));
        let vars: std::collections::HashMap<_, _> = command
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().to_string(),
                    v.map(|s| s.to_string_lossy().to_string()),
                )
            })
            .collect();
        assert_eq!(vars["NEEDLE_TELEMETRY"].as_deref(), Some("0"));
        assert_eq!(
            vars["NEEDLE_WHISTLE_WEIGHTS"].as_ref().map(PathBuf::from),
            Some(bundle.join("whistle/whistle.cact"))
        );
        std::fs::remove_dir_all(root).expect("cleanup");
    }
    #[test]
    fn missing_and_partial_bundles_fail_instead_of_searching_the_checkout() {
        let root = scratch();
        assert!(resolve(Some(&root), None, false).is_err());
        let bundle = fixture(&root);
        std::fs::remove_file(bundle.join("whistle/libneedle.dll")).expect("remove");
        assert!(resolve(Some(&root), None, false)
            .expect_err("partial bundle")
            .contains("libneedle.dll"));
        assert!(
            resource_candidates(Some(&root), "scripts/piper_server.py", false)
                .iter()
                .all(|p| p.starts_with(&root))
        );
        std::fs::remove_dir_all(root).expect("cleanup");
    }
    #[test]
    fn explicit_interpreter_is_validated() {
        let root = scratch();
        assert!(resolve(Some(&root), Some(root.join("missing.exe")), false).is_err());
        let python = root.join("chosen.exe");
        std::fs::write(&python, b"fixture").expect("python");
        assert_eq!(
            resolve(Some(&root), Some(python.clone()), false)
                .expect("override")
                .python,
            python
        );
        std::fs::remove_dir_all(root).expect("cleanup");
    }
}
