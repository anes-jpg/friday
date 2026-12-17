//! Retain the actual Harness invocation, independently of its AgentCore waiter.
//! No deadline or dropped oneshot may discard the future that owns the work.

use super::foreground::ForegroundWork;
use std::future::Future;
use tokio::sync::oneshot;

/// Absence may choose a local implementation. An attempted remote operation,
/// including a returned error, is never replayed through the local future.
pub(crate) async fn remote_or_local<T>(
    remote: Option<Result<T, String>>,
    local: impl Future<Output = T>,
) -> Result<T, String> {
    match remote {
        Some(result) => result,
        None => Ok(local.await),
    }
}

/// The caller must preserve its exact CURRENT_RUN scope on `future`. This token
/// owns only the invocation task: subprocesses/transports retain their separate
/// obligations until their own resources and outcomes have been reconciled.
pub(crate) async fn run<T>(
    work: ForegroundWork,
    future: impl Future<Output = Result<T, String>> + Send + 'static,
) -> Result<T, String>
where
    T: Send + 'static,
{
    let (send, receive) = oneshot::channel();
    // Registration precedes this spawn, and no await occurs before transfer.
    tokio::spawn(async move {
        let result = future.await;
        let result = match work.finish() {
            Ok(()) => result,
            Err(error) => Err(error),
        };
        let _ = send.send(result);
    });
    receive.await.map_err(|_| {
        "The retained native invocation ended without confirmed settlement; cleanup ownership remains unresolved".to_string()
    })?
}

/// Inert native owner for cross-module lifecycle regressions. The returned
/// closure retains the fixture's registry/database and seals its exact owner.
#[cfg(test)]
pub(crate) fn test_invocation_work() -> (
    ForegroundWork,
    super::foreground::ForegroundCleanup,
    impl FnOnce() -> Result<(), String> + Send,
) {
    use super::foreground::Registry;
    use super::StoredAction;
    use crate::memory::db::Database;
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    let db = Arc::new(Mutex::new(Database::open_in_memory().unwrap()));
    let registry = Registry::default();
    let scope = registry.scope(&db, "runtime", "generation").unwrap();
    registry.activate(&db, "runtime", "generation").unwrap();
    let claim: StoredAction = serde_json::from_value(json!({
        "action":{"id":"action","runtimeId":"runtime","sessionId":"session","sdkSessionId":"sdk","callId":"call","requestId":"request","threadId":"thread","projectId":null,"root":"root","providerProfileId":"profile","providerFingerprint":"fingerprint","tool":"fs.read","args":{},"status":"claimed","runId":null,"plan":null,"result":null,"error":null,"createdAt":0,"updatedAt":0},
        "runtimeGeneration":"generation","requestedArgs":{},"expectedProjectRoot":null
    })).unwrap();
    let work = registry.admit(&db, &claim, "invocation").unwrap();
    (work, scope, move || {
        let sealed = registry.seal("runtime", Some("generation"));
        drop(db);
        sealed
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    #[tokio::test]
    async fn dropped_invocation_waiter_retains_same_future_until_exact_join() {
        let (work, scope, seal) = test_invocation_work();
        let executions = Arc::new(AtomicUsize::new(0));
        let calls = executions.clone();
        let (entered, entering) = oneshot::channel();
        let (release, wait) = oneshot::channel();
        let waiter = tokio::spawn(run(work, async move {
            calls.fetch_add(1, Ordering::SeqCst);
            entered.send(()).unwrap();
            wait.await.unwrap();
            Ok(())
        }));
        entering.await.unwrap();
        waiter.abort();
        assert!(waiter.await.unwrap_err().is_cancelled());
        seal().unwrap();
        assert!(scope.wait_settled(Duration::from_millis(20)).await.is_err());
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        release.send(()).unwrap();
        scope.wait_settled(Duration::from_secs(1)).await.unwrap();
        assert_eq!(executions.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn attempted_remote_operation_never_polls_local_fallback() {
        let local_calls = AtomicUsize::new(0);
        let failed = remote_or_local::<serde_json::Value>(
            Some(Err("Remote outcome is unknown".into())),
            async {
                local_calls.fetch_add(1, Ordering::SeqCst);
                json!({"replayed":true})
            },
        )
        .await;
        assert!(failed.unwrap_err().contains("unknown"));
        let explicit_error = remote_or_local(Some(Ok(json!({"status":"error"}))), async {
            local_calls.fetch_add(1, Ordering::SeqCst);
            json!({"replayed":true})
        })
        .await
        .unwrap();
        assert_eq!(explicit_error["status"], "error");
        assert_eq!(local_calls.load(Ordering::SeqCst), 0);
        let local = remote_or_local(None, async {
            local_calls.fetch_add(1, Ordering::SeqCst);
            json!({"local":true})
        })
        .await
        .unwrap();
        assert_eq!(local["local"], true);
        assert_eq!(local_calls.load(Ordering::SeqCst), 1);
    }
}
