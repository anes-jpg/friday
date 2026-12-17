//! Provider-specific secret header storage. Public profiles contain names only.
use std::collections::{BTreeMap, BTreeSet};

pub type HeaderValues = BTreeMap<String, String>;

pub fn validate_names(names: &[String]) -> Result<(), String> {
    if names.len() > 16 { return Err("Use at most 16 gateway headers.".into()); }
    let mut seen = BTreeSet::new();
    for name in names {
        if name.is_empty() || name.len() > 128 || name != &name.to_ascii_lowercase()
            || reqwest::header::HeaderName::from_bytes(name.as_bytes()).is_err()
            || !seen.insert(name)
            || matches!(name.as_str(), "authorization" | "host" | "cookie" | "connection" | "content-length" | "content-type" | "transfer-encoding" | "proxy-authorization" | "accept" | "accept-encoding" | "trailer" | "te" | "upgrade")
        { return Err("Use unique lowercase gateway header names. Authorization and transport headers are managed by FRIDAY.".into()); }
    }
    Ok(())
}

pub fn validate_values(values: &HeaderValues) -> Result<(), String> {
    validate_names(&values.keys().cloned().collect::<Vec<_>>())?;
    for value in values.values() {
        if value.trim().is_empty() || value.len() > 8192
            || value.bytes().any(|byte| byte.is_ascii_control())
            || reqwest::header::HeaderValue::from_str(value).is_err()
        { return Err("Enter a valid value for each gateway header in provider credentials.".into()); }
    }
    Ok(())
}

/// Missing values remain explicit so requests fail locally rather than silently
/// omitting an authentication header. Incomplete profiles can still be saved.
pub fn select_values(names: &[String], values: &HeaderValues) -> Result<HeaderValues, String> {
    validate_names(names)?;
    Ok(names.iter().map(|name| (name.clone(), values.get(name).cloned().unwrap_or_default())).collect())
}

pub fn credential(id: &str) -> Result<keyring::Entry, String> {
    crate::credential_policy::require_credential_access()?;
    keyring::Entry::new("friday-assistant", &format!("provider-headers/{id}"))
        .map_err(|_| "Gateway credential storage is unavailable.".to_string())
}

fn read_values_with_policy<F>(access_disabled: bool, read: F) -> Result<HeaderValues, String>
where
    F: FnOnce() -> Result<HeaderValues, String>,
{
    if access_disabled {
        return Ok(HeaderValues::new());
    }
    read()
}

pub fn read_values(id: &str) -> Result<HeaderValues, String> {
    read_values_with_policy(
        crate::credential_policy::is_credential_access_disabled(),
        || match credential(id)?.get_password() {
            Ok(raw) => serde_json::from_str(&raw)
                .map_err(|_| "Saved gateway headers could not be read. Replace them in provider credentials.".into()),
            Err(keyring::Error::NoEntry) => Ok(HeaderValues::new()),
            Err(_) => Err("Gateway credential storage is unavailable.".into()),
        },
    )
}

fn write_values_with_access<F>(
    values: &HeaderValues,
    require_access: impl FnOnce() -> Result<(), String>,
    write: F,
) -> Result<(), String>
where
    F: FnOnce(Option<String>) -> Result<(), String>,
{
    require_access()?;
    let encoded = if values.is_empty() {
        None
    } else {
        validate_values(values)?;
        Some(serde_json::to_string(values).map_err(|_| "Cannot encode gateway credentials.".to_string())?)
    };
    write(encoded)
}

pub fn write_values(id: &str, values: &HeaderValues) -> Result<(), String> {
    write_values_with_access(
        values,
        crate::credential_policy::require_credential_access,
        |encoded| {
            let entry = credential(id)?;
            match encoded {
                Some(raw) => entry
                    .set_password(&raw)
                    .map_err(|_| "Gateway credentials could not be saved.".into()),
                None => match entry.delete_credential() {
                    Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                    Err(_) => Err("Gateway credentials could not be removed.".into()),
                },
            }
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_gateway_credential_read_returns_empty_without_calling_store() {
        let result = read_values_with_policy(true, || {
            panic!("credential store must not be reached when access is disabled")
        })
        .expect("disabled gateway reads are treated as absent");
        assert!(result.is_empty());
    }

    #[test]
    fn disabled_gateway_credential_write_fails_before_calling_store() {
        let values = HeaderValues::from([("x-gateway".into(), "private-value".into())]);
        let mut store_touched = false;
        let result = write_values_with_access(
            &values,
            || Err("credential access disabled".into()),
            |_| {
                store_touched = true;
                Ok(())
            },
        );
        assert!(result.is_err());
        assert!(!store_touched);
    }

    #[test]
    fn gateway_headers_validate_without_echoing_secrets() {
        let values = HeaderValues::from([("x-openai-actor-authorization".into(), "fixture-private-token".into())]);
        assert!(validate_values(&values).is_ok());
        for name in ["authorization", "host", "cookie", "Content-Length", "bad name", "x-bad\r\n"] {
            assert!(validate_values(&HeaderValues::from([(name.into(), "fixture-private-token".into())])).is_err());
        }
        for value in ["", "secret\r\ninjected: value", "secret\0value"] {
            let error = validate_values(&HeaderValues::from([("x-gateway".into(), value.into())])).expect_err("invalid value");
            assert!(!error.contains("secret"));
        }
    }
    #[test]
    fn selected_headers_never_inherit_another_route_and_missing_values_fail() {
        let values = HeaderValues::from([("x-first".into(), "private-one".into()), ("x-second".into(), "private-two".into())]);
        let selected = select_values(&["x-first".into()], &values).expect("select");
        assert_eq!(selected.len(), 1);
        assert_eq!(selected["x-first"], "private-one");
        let missing = select_values(&["x-missing".into()], &values).expect("incomplete profile");
        assert!(validate_values(&missing).is_err());
        assert!(select_values(&[], &values).expect("no headers").is_empty());
    }
}
