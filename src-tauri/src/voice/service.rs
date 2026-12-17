//! Own the local Piper worker; no unverified listener counts as ready.
use super::runtime;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Child;

#[derive(Clone, Debug, Default, Serialize)]
pub struct ServiceStatus {
    pub ready: bool,
    pub error: Option<String>,
}

struct Worker {
    child: Child,
    instance: String,
    diagnostics: Arc<Mutex<String>>,
}

#[derive(Default)]
struct ServiceState {
    worker: Option<Worker>,
    status: ServiceStatus,
}

pub struct PiperService {
    state: tokio::sync::Mutex<ServiceState>,
    port: u16,
}

impl Default for PiperService {
    fn default() -> Self {
        Self {
            state: tokio::sync::Mutex::new(ServiceState::default()),
            port: 8880,
        }
    }
}

fn matches_worker(body: &Value, instance: &str, pid: u32) -> bool {
    body["status"] == "ok"
        && body["engine"] == "piper-tts"
        && body["service"] == "friday-local-speech"
        && body["instance"] == instance
        && body["pid"] == pid
        && body["default_voice"].as_str().is_some_and(|voice| {
            body["voices"]
                .as_array()
                .is_some_and(|voices| voices.iter().any(|item| item.as_str() == Some(voice)))
        })
}

async fn healthy(port: u16, worker: &Worker) -> bool {
    let Some(pid) = worker.child.id() else {
        return false;
    };
    let Ok(client) = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(500))
        .build()
    else {
        return false;
    };
    let Ok(response) = client
        .get(format!("http://127.0.0.1:{port}/v1/health"))
        .send()
        .await
    else {
        return false;
    };
    if !response.status().is_success() {
        return false;
    }
    let Ok(body) = response.json::<Value>().await else {
        return false;
    };
    matches_worker(&body, &worker.instance, pid)
}

async fn stop(state: &mut ServiceState) {
    if let Some(mut worker) = state.worker.take() {
        let _ = worker.child.kill().await;
        let _ = worker.child.wait().await;
    }
    state.status.ready = false;
}

impl PiperService {
    pub async fn status(&self) -> ServiceStatus {
        let mut state = self.state.lock().await;
        if let Some(worker) = state.worker.as_mut() {
            match worker.child.try_wait() {
                Ok(None) => {
                    let ready = healthy(self.port, worker).await;
                    state.status.ready = ready;
                    state.status.error = if ready {
                        None
                    } else {
                        Some("Local speech service stopped responding. Retry local speech.".into())
                    };
                }
                _ => {
                    stop(&mut state).await;
                    state.status.error =
                        Some("Local speech service stopped. Retry local speech.".into());
                }
            }
        }
        state.status.clone()
    }

    pub async fn ensure(&self, resources: Option<&Path>) -> Result<(), String> {
        let mut state = self.state.lock().await;
        if let Some(worker) = state.worker.as_mut() {
            if matches!(worker.child.try_wait(), Ok(None)) && healthy(self.port, worker).await {
                state.status = ServiceStatus {
                    ready: true,
                    error: None,
                };
                return Ok(());
            }
        }
        stop(&mut state).await;
        crate::boot_trace::mark("speech_runtime_discovery_begin");
        let result = self.start(&mut state, resources).await;
        if let Err(error) = &result {
            stop(&mut state).await;
            state.status.error = Some(error.clone());
        }
        result
    }

    async fn start(
        &self,
        state: &mut ServiceState,
        resources: Option<&Path>,
    ) -> Result<(), String> {
        let runtime = match runtime::discover(resources) {
            Ok(runtime) => {
                crate::boot_trace::mark("speech_runtime_discovery_complete");
                runtime
            }
            Err(error) => {
                crate::boot_trace::mark("speech_runtime_discovery_failed");
                return Err(error);
            }
        };
        let script = match runtime::piper_script(resources) {
            Ok(script) => {
                crate::boot_trace::mark("speech_script_discovery_complete");
                script
            }
            Err(error) => {
                crate::boot_trace::mark("speech_script_discovery_failed");
                return Err(error);
            }
        };
        if matches!(
            tokio::time::timeout(
                Duration::from_millis(300),
                tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, self.port))
            )
            .await,
            Ok(Ok(_))
        ) {
            return Err(format!("Port {} is used by another process. Close the other speech service, then retry local speech.", self.port));
        }
        let instance = uuid::Uuid::now_v7().to_string();
        let mut command = runtime.command(&script);
        command
            .arg(self.port.to_string())
            .arg("--parent-stdin")
            .env("FRIDAY_PIPER_INSTANCE", &instance)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        crate::boot_trace::mark("speech_worker_spawn_begin");
        let mut child = match tokio::process::Command::from(command)
            .kill_on_drop(true)
            .spawn()
        {
            Ok(child) => {
                crate::boot_trace::mark("speech_worker_spawned");
                child
            }
            Err(error) => {
                crate::boot_trace::mark("speech_worker_spawn_failed");
                return Err(format!("Could not start local speech: {error}"));
            }
        };
        let diagnostics = Arc::new(Mutex::new(String::new()));
        if let Some(stderr) = child.stderr.take() {
            let tail = diagnostics.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if let Ok(mut text) = tail.lock() {
                        *text = line.chars().take(1000).collect();
                    }
                }
            });
        }
        state.worker = Some(Worker {
            child,
            instance,
            diagnostics,
        });
        let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
        while tokio::time::Instant::now() < deadline {
            let worker = state.worker.as_mut().ok_or("Speech worker disappeared")?;
            if let Some(exit) = worker.child.try_wait().map_err(|e| e.to_string())? {
                let detail = worker
                    .diagnostics
                    .lock()
                    .map(|s| s.clone())
                    .unwrap_or_default();
                return Err(format!("Local speech exited ({exit}). {detail} Repair the speech installation or retry."));
            }
            if healthy(self.port, worker).await {
                crate::boot_trace::mark("speech_worker_ready");
                state.status = ServiceStatus {
                    ready: true,
                    error: None,
                };
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
        crate::boot_trace::mark("speech_worker_startup_timeout");
        Err("Local speech startup timed out. Repair the speech installation or retry.".into())
    }

    /// Exit callback cannot await. kill_on_drop and control-pipe EOF cover a
    /// concurrent startup; otherwise terminate our owned child immediately.
    pub fn stop_on_exit(&self) {
        if let Ok(mut state) = self.state.try_lock() {
            if let Some(worker) = state.worker.as_mut() {
                let _ = worker.child.start_kill();
            }
            state.status.ready = false;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn readiness_requires_our_instance_and_a_loaded_default_voice() {
        let mut body = serde_json::json!({"status":"ok","engine":"piper-tts","service":"friday-local-speech","instance":"ours","pid":123,"default_voice":"alba","voices":["alba"]});
        assert!(matches_worker(&body, "ours", 123));
        assert!(!matches_worker(&body, "other", 123));
        assert!(!matches_worker(&body, "ours", 321));
        body["voices"] = serde_json::json!([]);
        assert!(!matches_worker(&body, "ours", 123));
        assert!(!matches_worker(
            &serde_json::json!({"status":"ok"}),
            "ours",
            123
        ));
    }

    #[tokio::test]
    async fn owned_service_starts_once_recovers_and_stops_without_audio() {
        let reservation = std::net::TcpListener::bind("127.0.0.1:0").expect("port");
        let port = reservation.local_addr().expect("address").port();
        drop(reservation);
        let service = PiperService {
            port,
            ..Default::default()
        };
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        service.ensure(Some(&root)).await.expect("start");
        let pid = service
            .state
            .lock()
            .await
            .worker
            .as_ref()
            .expect("worker")
            .child
            .id();
        assert!(service.status().await.ready);
        service.ensure(Some(&root)).await.expect("idempotent start");
        assert_eq!(
            pid,
            service
                .state
                .lock()
                .await
                .worker
                .as_ref()
                .expect("worker")
                .child
                .id()
        );
        service
            .state
            .lock()
            .await
            .worker
            .as_mut()
            .expect("worker")
            .child
            .kill()
            .await
            .expect("simulate crash");
        assert!(!service.status().await.ready);
        service
            .ensure(Some(&root))
            .await
            .expect("retry after crash");
        assert_ne!(
            pid,
            service
                .state
                .lock()
                .await
                .worker
                .as_ref()
                .expect("worker")
                .child
                .id()
        );
        stop(&mut *service.state.lock().await).await;
        assert!(!service.status().await.ready);
        assert!(std::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port)).is_err());
    }

    #[tokio::test]
    async fn occupied_port_is_reported_and_its_owner_is_preserved() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("port");
        let service = PiperService {
            port: listener.local_addr().expect("address").port(),
            ..Default::default()
        };
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        assert!(service
            .ensure(Some(&root))
            .await
            .expect_err("conflict")
            .contains("another process"));
        assert!(std::net::TcpStream::connect(listener.local_addr().expect("address")).is_ok());
        assert!(service.state.lock().await.worker.is_none());
    }
}
