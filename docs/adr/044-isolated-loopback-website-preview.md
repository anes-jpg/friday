# ADR 044: Render loopback websites at their own origin

Status: accepted for the reported native preview defect; 25 November 2026. No dependency or native permission added.

The previous sandbox=allow-scripts made a local framework server’s document an opaque origin. Actual Next16.4.6 dev assets were denied403, leaving a Times New Roman page and natural-size image. Referrer-policy changes alone did not fix it. The normal native preview GET/HTTP200 readiness check did not detect this asset failure.

For a validated HTTP(S) loopback server whose origin differs from the operator, use allow-scripts allow-same-origin. Validation runs before the sandbox value is returned. External hosts, credentials, script/data schemes and the operator origin are rejected. Local HTML/data documents keep allow-scripts only. Forms, top navigation, popups and downloads are not added to the sandbox; Open website is the full-browser path. No remote Tauri capability is enabled.

This retains the preview server’s own origin, not the operator origin. Actual native diagnostic confirms parent.document is unreadable and workspace_snapshot native IPC is denied by Tauri ACL. Tauri bridge globals may be injected into a child; their presence alone is not authorization. Never treat arbitrary loopback content as trusted instructions or native authority.

A shared canvas uses normal responsive layout, or explicit1440x900/390x844 viewports with CSS fit scaling. A native modal dialog moves the same iframe into the top layer, preserving site state, focus and navigation across expansion/collapse. Untrusted HTML is not promoted to a local origin. UI warns that full browser actions use Open website; successful command logs are collapsed, failures stay inspectable.

Primary references: Next’s installed block-cross-site-dev.js and allowedDevOrigins documentation; MDN iframe sandbox, HTMLDialogElement and CSS typed-arithmetic documentation. Watermelon ButtonGroup8 source informed the paired preview/external controls, using existing FRIDAY buttons. Browser canvas17checks exercise actual Next assets; native ACL proof is separate. Full app968tests/113files, TypeScript and production build pass before the native refresh. The new native build/smoke remains required before claiming the running Windows app contains this source.
