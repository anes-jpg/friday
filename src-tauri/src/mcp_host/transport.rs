use pmcp::shared::streamable_http::StreamableHttpTransport;
use pmcp::shared::{StdioTransport, Transport, TransportMessage};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, ChildStdout};

const LIMIT: usize = 2_000_000;
#[path = "stdio_child.rs"]
pub(super) mod stdio_child;

#[cfg(all(windows, not(test)))]
pub(super) fn bootstrap_program() -> Result<std::path::PathBuf, String> {
    std::env::current_exe().map_err(|_| "MCP launch helper is unavailable".into())
}
#[cfg(all(windows, test))]
pub(super) fn bootstrap_program() -> Result<std::path::PathBuf, String> {
    static HELPER: std::sync::OnceLock<Result<std::path::PathBuf, String>> =
        std::sync::OnceLock::new();
    HELPER
        .get_or_init(|| {
            let folder =
                std::env::temp_dir().join(format!("friday-mcp-gate-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&folder).map_err(|e| e.to_string())?;
            let executable = folder.join("mcp-gate.exe");
            let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../tests/fixtures/mcp-stdio-gate.rs");
            let result = std::process::Command::new("rustc")
                .arg(source)
                .arg("-o")
                .arg(&executable)
                .output()
                .map_err(|e| e.to_string())?;
            if !result.status.success() {
                return Err(format!(
                    "MCP test gate could not compile: {}",
                    String::from_utf8_lossy(&result.stderr)
                ));
            }
            Ok(executable)
        })
        .clone()
}

#[cfg(windows)]
pub struct OwnedTree(pub crate::better_tstack::ProcessTree);
#[cfg(windows)]
impl std::fmt::Debug for OwnedTree {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Owned MCP process tree")
    }
}
#[cfg(windows)]
impl Drop for OwnedTree {
    fn drop(&mut self) {
        let _ = self.0.terminate();
    }
}

#[derive(Debug)]
pub struct ChildTransport {
    #[cfg(windows)]
    pub tree: OwnedTree,
    pub child: Child,
    pub input: ChildStdin,
    pub output: ChildStdout,
    pub partial: Vec<u8>,
}

// The persistent buffer survives pmcp's short, cancellable receive slices.
#[pmcp::async_trait]
impl Transport for ChildTransport {
    async fn send(&mut self, message: TransportMessage) -> pmcp::Result<()> {
        let mut bytes = StdioTransport::serialize_message(&message)?;
        bytes.push(b'\n');
        self.input
            .write_all(&bytes)
            .await
            .map_err(|e| pmcp::Error::Internal(e.to_string()))?;
        self.input
            .flush()
            .await
            .map_err(|e| pmcp::Error::Internal(e.to_string()))
    }
    async fn receive(&mut self) -> pmcp::Result<TransportMessage> {
        loop {
            if let Some(end) = self.partial.iter().position(|b| *b == b'\n') {
                if end > LIMIT {
                    return Err(pmcp::Error::Internal("MCP frame exceeds 2 MB".into()));
                }
                let line: Vec<u8> = self.partial.drain(..=end).collect();
                if line.iter().all(u8::is_ascii_whitespace) {
                    continue;
                }
                return StdioTransport::parse_message(&line);
            }
            if self.partial.len() >= LIMIT {
                return Err(pmcp::Error::Internal("MCP frame exceeds 2 MB".into()));
            }
            let mut bytes = [0_u8; 8192];
            let count = self
                .output
                .read(&mut bytes)
                .await
                .map_err(|e| pmcp::Error::Internal(e.to_string()))?;
            if count == 0 {
                return Err(pmcp::Error::Internal("MCP process closed stdout".into()));
            }
            self.partial.extend_from_slice(&bytes[..count]);
        }
    }
    async fn close(&mut self) -> pmcp::Result<()> {
        #[cfg(windows)]
        self.tree
            .0
            .terminate_and_wait()
            .await
            .map_err(pmcp::Error::Internal)?;
        self.child
            .kill()
            .await
            .map_err(|e| pmcp::Error::Internal(e.to_string()))
    }
}

#[derive(Debug)]
pub enum HostTransport {
    Http(StreamableHttpTransport),
    Stdio(ChildTransport),
}
#[pmcp::async_trait]
impl Transport for HostTransport {
    async fn send(&mut self, message: TransportMessage) -> pmcp::Result<()> {
        match self {
            Self::Http(t) => t.send(message).await,
            Self::Stdio(t) => t.send(message).await,
        }
    }
    async fn receive(&mut self) -> pmcp::Result<TransportMessage> {
        match self {
            Self::Http(t) => t.receive().await,
            Self::Stdio(t) => t.receive().await,
        }
    }
    async fn close(&mut self) -> pmcp::Result<()> {
        match self {
            Self::Http(t) => t.close().await,
            Self::Stdio(t) => t.close().await,
        }
    }
}

// Aborting a worker drops the child (kill_on_drop), and closes HTTP's shared
// receiver/session even when the SDK still owns a background SSE reader.
pub struct HttpCleanup(pub Option<StreamableHttpTransport>);
impl Drop for HttpCleanup {
    fn drop(&mut self) {
        if let Some(mut transport) = self.0.take() {
            tokio::spawn(async move {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(3), transport.close())
                    .await;
            });
        }
    }
}
