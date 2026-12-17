//! Read-only reviewed output snapshots, selected by an owned action identity.
//! Neither the renderer nor this command accepts a filesystem path.

use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::State;

const MAX_BYTES: usize = 16 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OfficePreview {
    media_type: String,
    base64: String,
    bytes: usize,
    sha256: String,
    destination: String,
    stage: &'static str,
}

pub(crate) fn encode(
    bytes: &[u8],
    media_type: &str,
    expected_sha256: &str,
    destination: &str,
    stage: &'static str,
) -> Result<OfficePreview, String> {
    if bytes.len() > MAX_BYTES || !matches!(stage, "prepared" | "published" | "undone") {
        return Err("Office preview exceeds its owned snapshot contract.".into());
    }
    let valid = match media_type {
        "application/pdf" => bytes.starts_with(b"%PDF-"),
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "text/plain" | "text/csv" => std::str::from_utf8(bytes).is_ok(),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        | "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        | "application/vnd.oasis.opendocument.text"
        | "application/vnd.oasis.opendocument.spreadsheet"
        | "application/vnd.oasis.opendocument.presentation" => bytes.starts_with(b"PK\x03\x04"),
        _ => false,
    };
    let sha256 = format!("{:x}", Sha256::digest(bytes));
    if !valid || sha256 != expected_sha256 || destination.is_empty() || destination.len() > 4096 {
        return Err("Office preview does not match the exact reviewed output evidence.".into());
    }
    Ok(OfficePreview {
        media_type: media_type.into(),
        base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        bytes: bytes.len(),
        sha256,
        destination: destination.into(),
        stage,
    })
}

#[tauri::command]
pub(crate) async fn dsh_office_preview(
    session_id: String,
    project_id: Option<String>,
    action_id: String,
    state: State<'_, crate::AppState>,
) -> Result<OfficePreview, String> {
    let host = state.dsh.host_actions()?.clone();
    tokio::task::spawn_blocking(move || {
        host.office_preview(&session_id, project_id.as_deref(), &action_id)
    })
    .await
    .map_err(|_| "Office preview did not finish.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn office_preview_is_a_bounded_typed_verified_snapshot() {
        let bytes = b"%PDF-1.7\nfixture";
        let sha = format!("{:x}", Sha256::digest(bytes));
        let view = encode(
            bytes,
            "application/pdf",
            &sha,
            "C:\\work\\result.pdf",
            "prepared",
        )
        .unwrap();
        assert_eq!(view.bytes, bytes.len());
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(view.base64)
                .unwrap(),
            bytes
        );
        assert!(encode(bytes, "image/png", &sha, "x", "published").is_err());
        assert!(encode(bytes, "text/html", &sha, "x", "published").is_err());
        assert!(encode(bytes, "application/pdf", &"0".repeat(64), "x", "undone").is_err());
        assert!(encode(bytes, "application/pdf", &sha, "x", "current-file").is_err());
        let invalid_utf8 = b"\xff\xfe";
        assert!(encode(
            invalid_utf8,
            "text/plain",
            &format!("{:x}", Sha256::digest(invalid_utf8)),
            "x",
            "prepared"
        )
        .is_err());
    }
}
