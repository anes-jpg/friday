//! Root-authored regression module for the actual private host transport.
//! Register as a cfg(test) child of dsh_host_server after core integration.
//! Authored only: no server, provider, or native acceptance is claimed yet.

use super::*;

const INPUT_ROUTES: [&str; 6] = [
    "/goal-input/next",
    "/goal-input/bind-claim",
    "/goal-input/result",
    "/goal-input/claimed",
    "/goal-input/close-request",
    "/goal-input/closed",
];

fn input_headers(path: &str, extra: &str) -> String {
    format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:1234\r\nAuthorization: Bearer input-fixture-token\r\nContent-Type: application/json\r\nContent-Length: 2\r\n{extra}\r\n"
    )
}

#[test]
fn occupied_input_transport_preserves_auth_origin_body_and_header_guards() {
    for path in INPUT_ROUTES {
        let request = input_headers(path, "");
        assert_eq!(
            parse_headers(request.as_bytes(), "127.0.0.1:1234", "input-fixture-token")
                .expect("exact private input route"),
            (path.to_owned(), 2)
        );
        assert!(parse_headers(request.as_bytes(), "127.0.0.1:1234", "other-token").is_err());
        assert!(parse_headers(request.as_bytes(), "localhost:1234", "input-fixture-token").is_err());
        for extra in [
            "Origin: https://example.com\r\n",
            "Transfer-Encoding: chunked\r\n",
            "Content-Length: 2\r\n",
            "Authorization: Bearer input-fixture-token\r\n",
            "Host: 127.0.0.1:1234\r\n",
            "Expect: 100-continue\r\n",
            " Invalid: folded\r\n",
        ] {
            assert!(
                parse_headers(input_headers(path, extra).as_bytes(), "127.0.0.1:1234", "input-fixture-token").is_err(),
                "{path} accepted ambiguous or cross-origin headers"
            );
        }
        for method in ["GET", "OPTIONS", "PUT", "DELETE"] {
            assert!(parse_headers(request.replacen("POST", method, 1).as_bytes(), "127.0.0.1:1234", "input-fixture-token").is_err());
        }
        assert!(parse_headers(
            request.replace("Content-Length: 2", "Content-Length: 65537").as_bytes(),
            "127.0.0.1:1234", "input-fixture-token"
        ).is_err());
    }
}

#[test]
fn occupied_input_transport_does_not_expose_submit_or_path_aliases() {
    for path in [
        "/goal-input", "/goal-input/", "/goal-input/submit", "/goal-input/voice-submit",
        "/goal-input/admit", "/goal-input/stop", "/goal-input/next/", "/goal-input/next?waitMs=1",
        "/goal-input/claimed#fragment", "/goal-input/../execute", "/goal-input/%2e%2e/execute",
        "//goal-input/next", "/GOAL-INPUT/next", "/goal-input\\next", "/goal-input/bind_claim",
    ] {
        assert!(parse_headers(input_headers(path, "").as_bytes(), "127.0.0.1:1234", "input-fixture-token").is_err(), "accepted unregistered input route {path}");
    }
}

#[test]
fn occupied_input_wire_evidence_refuses_extra_authority_fields() {
    let address = json!({"runtimeId":"runtime-a","runtimeGeneration":"generation-a",
        "sdkSessionId":"sdk-a","runId":"run-a","laneId":"lane-a"});
    let binding = json!({"address":address,"ticketId":"ticket-a","lease":"lease-a",
        "messageId":"message-a","contentSha256":"digest-a"});
    assert!(serde_json::from_value::<InputBindClaim>(binding.clone()).is_ok());
    let mut changed = binding;
    changed["execute"] = json!(true);
    assert!(serde_json::from_value::<InputBindClaim>(changed).is_err());

    let claimed = json!({"address":address,"ticketId":"ticket-a","claimId":"claim-a",
        "messageId":"message-a","contentSha256":"digest-a","turn":1});
    assert!(serde_json::from_value::<InputClaimed>(claimed.clone()).is_ok());
    let mut changed = claimed;
    changed["authority"] = json!({"approved":true});
    assert!(serde_json::from_value::<InputClaimed>(changed).is_err());

    let result = json!({"address":address,"ticketId":"ticket-a","claimId":"claim-a",
        "messageId":"message-a","outcome":"returned"});
    assert!(serde_json::from_value::<InputDispatchResult>(result.clone()).is_ok());
    let mut changed = result;
    changed["accepted"] = json!(true);
    assert!(serde_json::from_value::<InputDispatchResult>(changed).is_err());

    let close = json!({"sdkSessionId":"sdk-a","runId":"run-a"});
    assert!(serde_json::from_value::<InputCloseRequest>(close.clone()).is_ok());
    let mut changed = close;
    changed["runtimeJoined"] = json!(true);
    assert!(serde_json::from_value::<InputCloseRequest>(changed).is_err());

    let closed = json!({"address":address,"closeId":"close-a","lease":"lease-a",
        "manifestSha256":"manifest-a","tickets":[]});
    assert!(serde_json::from_value::<InputClosed>(closed.clone()).is_ok());
    let mut changed = closed;
    changed["cancelled"] = json!(true);
    assert!(serde_json::from_value::<InputClosed>(changed).is_err());

    assert!(serde_json::from_value::<ControlNextRequest>(json!({"waitMs":0})).is_ok());
    for invalid in [json!({"waitMs":-1}), json!({"waitMs":1.5}), json!({"waitMs":"1"}),
        json!({"waitMs":null}), json!({"waitMs":1,"authority":true})] {
        assert!(serde_json::from_value::<ControlNextRequest>(invalid).is_err());
    }
}
