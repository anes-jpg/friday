# ADR 033: Native OAuth for MCP connections

Date: 10 November 2026

Status: Implemented; verification is recorded in the feature handoff.

## Decision

Extend the existing native MCP host with a public-client authorization-code flow using PKCE S256. No new crate is added. Enable `Win32_Security_Cryptography` on the existing `windows` dependency, using its verified Windows 10+ BCrypt RNG and SHA-256 functions. Continue using the existing reqwest, Tokio, Credential Manager and Tauri opener dependencies.

The user explicitly starts discovery and separately opens the resulting sign-in page. FRIDAY binds a private IPv4 loopback listener to an ephemeral port before publishing the authorization URL. A 256-bit state value, PKCE verifier, exact callback host/path and optional issuer check bind the response to that attempt. Invalid callbacks do not consume the attempt. Cancellation aborts the owned listener/network task, and the entire attempt expires after ten minutes.

Discovery supports protected-resource metadata from the 401 challenge and the resource/root well-known locations, followed by RFC 8414 and OpenID Connect metadata locations. Require S256 support and public-native-client compatibility. A configured public client ID may be used; otherwise FRIDAY requests dynamic registration with `application_type: native`, authorization-code/refresh grants and `token_endpoint_auth_method: none`. Client ID metadata URLs may be supplied as registered IDs when supported by the service; FRIDAY does not host its own metadata document.

Protected-resource identity must equal the saved MCP endpoint. Metadata must stay on the resource origin; authorization, registration and token endpoints must stay on the discovered issuer origin. Requests require HTTPS, with loopback HTTP only for explicitly local MCP connections. Redirects are disabled. Discovery/token JSON is bounded to 64 KB, requests to twenty seconds, and URLs, tokens and scopes have explicit size/character limits. Error messages never include token responses or reqwest errors that could contain sensitive URLs.

Each UI start supplies a UUID attempt identity. Native progress exposes that identity, and explicit cancel/open calls must match it. Polling another window's status never transfers ownership. Unmount cleanup cancels only its own attempt, including an exact cleanup after a late start response. Native registration retains the database guard through insertion in the authorization map, serializing connect/save with authorization startup so both cannot publish concurrent work in the old gap. Disconnect and signout intentionally retain server-wide cancellation.

Tokens and refresh metadata are serialized only into Windows Credential Manager. SQLite holds an opaque credential reference; the UI receives progress, public authorization URL, issuer and granted scopes. Persistence verifies the original saved configuration and credential reference, so edits, replacement, removal or cancellation cannot redirect a late token result. Existing bearer/stdio credentials remain compatible. OAuth credentials are scoped to the exact endpoint, including path, and cannot be supplied through the ordinary save command.

An explicitly requested reconnect refreshes a token whose known expiry is within sixty seconds, rotates the credential reference, and then starts a fresh MCP session. A token that expires during a connected session prevents new tool calls and asks for reconnect. Failed token requests and tool calls are never automatically replayed. Remote tool calls retain the existing Red confirmation flow regardless of OAuth scopes or server annotations.

Sign out cancels an authorization attempt, disconnects the MCP session, removes the credential reference, and deletes the local Credential Manager entry. It does **not** claim to revoke the account's grant at the provider; the user can revoke that in the provider's account settings. A local credential deletion failure is reported after the connection has been signed out.

## Compatibility limits

Services requiring confidential client secrets, non-loopback native redirects, custom token authentication, missing S256 metadata, cross-origin metadata/endpoints, or resource identifiers differing from the configured endpoint need a compatible public-client registration or the existing bearer-token mode. Pre-registered native clients must permit dynamic loopback ports as described by RFC 8252. Scope input is explicit; an empty scope input leaves default permission selection to the service's consent page.

No live provider login, real account modification or real Credential Manager write is needed for the regression suite. Pure checks cover PKCE's RFC 7636 vector, random state, metadata/issuer restrictions, callback binding, expiry/rotation, endpoint ownership and state changes. Local HTTP fixtures cover discovery, refresh form resource binding, response redaction and refused redirects. The native browser/credential path still needs a user-driven service login before claiming service-specific end-to-end support.

## References

- [MCP authorization, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [MCP authorization-server discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery)
- [MCP client registration](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration)
- [RFC 7636: PKCE](https://www.rfc-editor.org/rfc/rfc7636)
- [RFC 8252: OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252)

Installed sources checked: `windows` 0.58.0 BCrypt bindings and `tauri-plugin-opener` 2.5.5 `OpenerExt::open_url`.
