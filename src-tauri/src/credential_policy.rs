//! Process-scoped credential access policy for isolated acceptance runs.
//!
//! When `FRIDAY_DISABLE_CREDENTIAL_ACCESS` is present, FRIDAY must not consult
//! provider, gateway, MCP, or legacy credential stores for this process.

use std::ffi::OsStr;

pub(crate) const DISABLE_CREDENTIAL_ACCESS_ENV: &str = "FRIDAY_DISABLE_CREDENTIAL_ACCESS";

fn disabled_from(value: Option<&OsStr>) -> bool {
    value.is_some()
}

pub(crate) fn is_credential_access_disabled() -> bool {
    disabled_from(std::env::var_os(DISABLE_CREDENTIAL_ACCESS_ENV).as_deref())
}

pub(crate) fn require_credential_access() -> Result<(), String> {
    if is_credential_access_disabled() {
        Err("Credential access is disabled for this process.".into())
    } else {
        Ok(())
    }
}

/// Run a legacy credential read only when this process is allowed to access
/// credentials. Returning `None` keeps startup callers from accidentally
/// hydrating secrets from old database settings during isolated acceptance.
pub(crate) fn with_credential_access<T>(read: impl FnOnce() -> T) -> Option<T> {
    with_credential_access_state(is_credential_access_disabled(), read)
}

fn with_credential_access_state<T>(access_disabled: bool, read: impl FnOnce() -> T) -> Option<T> {
    if access_disabled {
        None
    } else {
        Some(read())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credential_access_switch_is_fail_closed_for_any_present_value() {
        assert!(!disabled_from(None));
        assert!(disabled_from(Some(OsStr::new(""))));
        assert!(disabled_from(Some(OsStr::new("1"))));
        assert!(disabled_from(Some(OsStr::new("unexpected"))));
    }

    #[test]
    fn disabled_credential_access_does_not_invoke_secret_read() {
        let mut called = false;
        let result = with_credential_access_state(true, || {
            called = true;
            "synthetic-secret"
        });
        assert!(result.is_none());
        assert!(!called);
    }
}
