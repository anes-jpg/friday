//! Narrow test-only facade over the unchanged dsh_live_tests fixture.
//! Register only as a child of that cfg(all(test, windows)) module.

use super::*;
use crate::harness_schedule_types::HarnessScheduleRun;

pub(crate) const FIXTURE_MODEL: &str = MODEL;
pub(crate) const FIXTURE_PROMPT: &str = PROMPT;
pub(crate) const FIXTURE_RESPONSE: &str = RESPONSE;

pub(crate) fn pinned_runtime() -> Result<PathBuf, String> {
    pinned_executable()
}

pub(crate) struct MatrixFixture {
    inner: OwnedFixture,
}

impl MatrixFixture {
    pub(crate) fn create() -> Result<Self, String> {
        Ok(Self {
            inner: OwnedFixture::create()?,
        })
    }

    pub(crate) fn root(&self) -> &Path {
        &self.inner.root
    }

    pub(crate) fn home(&self) -> &Path {
        &self.inner.home
    }

    pub(crate) fn workspace(&self) -> &Path {
        &self.inner.workspace
    }

    pub(crate) fn check_home(&self) -> Result<(), String> {
        no_persisted_placeholder(&self.inner.home)
    }
}

pub(crate) struct MatrixProvider {
    inner: MockProvider,
}

impl MatrixProvider {
    pub(crate) async fn start() -> Result<Self, String> {
        Ok(Self {
            inner: MockProvider::start("chat").await?,
        })
    }

    pub(crate) fn base_url(&self) -> &str {
        &self.inner.base_url
    }

    pub(crate) fn request_count(&self) -> Result<usize, String> {
        Ok(self.inner.observed()?.len())
    }

    pub(crate) fn check_requests(&self, expected: usize) -> Result<(), String> {
        let observed = self.inner.observed()?;
        require(
            expected <= 8
                && observed.len() == expected
                && observed.iter().all(|request| {
                    request.method == "POST"
                        && request.path == "/v1/chat/completions"
                        && request.model == MODEL
                        && request.expected_authorization
                        && request.streaming
                        && request.contains_fixture_prompt
                }),
            "The Engine matrix used an unexpected count or shape of loopback model requests",
        )
    }

    pub(crate) async fn stop(self) -> Result<(), String> {
        self.inner.stop().await
    }
}

pub(crate) fn check_native_completion(
    manager: &DshManager,
    run: &HarnessScheduleRun,
) -> Result<(), String> {
    let owner = run
        .runtime_owner
        .as_ref()
        .ok_or("The completed matrix occurrence has no runtime owner")?;
    let turn = completed_prompt_turn(
        manager,
        &owner.runtime_id,
        &run.target.sdk_session_id,
        &json!({
            "runtimeId":owner.runtime_id,
            "fridayTurnId":run.friday_turn_id,
            "messageId":run.sdk_message_id,
        }),
        RESPONSE,
        &[],
    )?;
    require(
        turn.turn == run.sdk_turn,
        "The matrix occurrence has another SDK turn identity",
    )
}

pub(crate) fn check_native_notifications(
    events: &[DshEvent],
    runtime_id: &str,
    sdk_session_id: &str,
) -> Result<(), String> {
    check_notifications(events, runtime_id, sdk_session_id)
}
