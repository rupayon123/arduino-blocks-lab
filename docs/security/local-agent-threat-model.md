# Local upload agent threat model

- Status: Maintained with the local-agent protocol
- Last reviewed: 2026-08-09
- Scope: `apps/agent`, `apps/web/src/agentClient.ts`, `apps/web/src/compilerAdapter.ts`, `apps/web/src/firmwareUploadAdapter.ts`, and `scripts/agent-preflight.mjs`

## Purpose and trust boundaries

The local agent lets the static Arduino Blocks Lab website call Arduino CLI and a USB serial device. It is intentionally a desktop loopback helper, not a hosted service or LAN bridge.

The security boundaries are:

1. An untrusted website or network host must not be able to drive the helper.
2. An allowed Arduino Blocks Lab origin receives an in-memory, origin-scoped session before RPC or WebSocket access.
3. A paired browser session may inspect boards and compile, but physical firmware upload also needs a human decision on a page served by the loopback helper.
4. Validated RPC parameters become argument-array entries for `execFile`/`spawn`; no request value is interpreted by a shell.
5. Arduino CLI, installed cores/libraries, and the connected board are outside the JavaScript process but are trusted only for the explicitly requested operation.

Protected assets include connected boards and serial data, the user's Arduino CLI configuration and filesystem, CPU/memory/process availability, sketch source, and the integrity of commands run under the user's account.

## Expected data flow

```text
Allowed web origin ── exact Origin check ──> POST /session
                  <── ephemeral token ──────
Allowed web origin ── token + strict RPC ──> localhost agent ── argv array ──> Arduino CLI / USB
                                              │
                                              └── upload challenge ──> local confirmation page
```

The session token is random, held only in process/browser memory, scoped to the request Origin, and expires after 30 minutes. Upload confirmation IDs are random, expire after five minutes, and grant exactly one matching upload.

## Threats and controls

| Threat | Control |
| --- | --- |
| Remote network access | Server binds unconditionally to `127.0.0.1`; no environment variable enables remote binding. |
| Drive-by website, CSRF, or DNS-rebinding browser request | Exact allowlist, strict Origin syntax, local Host check for requests without Origin, PNA/CORS response only after validation, and per-origin session token. |
| GitHub Pages deployment stops working | `https://rupayon123.github.io` remains a built-in exact origin; the repository path is not part of the browser Origin value. |
| Token replay from another site | Session lookup also compares the issuing Origin scope; token and WebSocket connections expire. |
| Unapproved firmware change | Both upload methods create a local challenge before physical upload. Verified `firmware.upload` approval is one-time and bound to session, exact artifact/source/manifest hashes, compile request, toolchain profile, Uno target, and port; legacy `sketch.upload` retains its source/dependency binding. |
| Arbitrary RPC or unexpected fields | Method allowlist and strict per-method Zod schemas reject unknown methods, extra fields, malformed identifiers, unsafe leading option text, and control characters. |
| Shell/argument/path injection | CLI uses `execFile`/`spawn` with argument arrays and no shell. Identifiers and ports are bounded; sketch names are reduced to a safe temporary directory/file name; temporary files use private mode and are deleted in `finally`. |
| Oversized or abusive input | JSON, sketch, serial write, URL, array, session, socket, monitor, rate, concurrent expensive-operation, timeout, and CLI-output limits are enforced. |
| Stale, substituted, or host-leaking simulation firmware | `compiler.compile` verifies the source hash, exact Uno target, discovered CLI/core profile, installed library pins, compile-result core, Intel HEX lengths/checksums/EOF, and response manifest. It returns only project-relative diagnostics and never returns CLI paths, build paths, or raw structured output. |
| Simulated firmware differs from physical firmware | The web adapter recomputes source and Intel HEX hashes. `firmware.upload` independently validates the artifact/manifest and rechecks the installed CLI, core, compiler identity/version, and library pins, writes that exact HEX privately, calls Arduino CLI with `-i` and `--verify` without recompiling, and returns a path-free identity receipt. |
| Duplicate upload after timeout or transport failure | The web adapter sets one RPC attempt and the native uploader invokes Arduino CLI once. Authentication repair may replay only a request rejected before dispatch; an ambiguous physical upload is never retried automatically. |
| Boards-index SSRF or credential leak | Index URLs require HTTPS, reject embedded credentials/fragments, and reject literal localhost/private/link-local targets. |
| Cross-origin serial access | Monitor ownership and event delivery are scoped to the paired app Origin. |
| Confirmation-page injection, clickjacking, or app self-approval | Dynamic values are HTML-escaped; CSP, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, no-referrer, and no-store are applied. Scripted `/confirm/*` reads and every decision request are rejected unless they come from the matching local-agent Origin; an originless GET/HEAD remains available for the human navigation. The route grants no CORS access, and POST additionally requires same-origin Fetch Metadata when present plus a random review token exposed only in the local page. |
| Secret committed to source | Sessions and confirmations are generated at runtime; no fixed pairing secret, paid credential, analytics key, or telemetry is used. |

## Security invariants

- The listening host remains the literal `127.0.0.1`.
- Production custom origins are exact HTTPS origins. HTTP is loopback-only.
- `/health` and local HTML pages do not execute board operations.
- `/rpc` and `/events` require a live session; failed authentication occurs before request dispatch.
- `sketch.upload` cannot reach core install, library install, compile, or upload until a matching approval is consumed.
- `firmware.upload` cannot reach native upload until a matching exact-artifact approval is consumed; it never invokes compile, core install, or library install.
- `firmware.upload` accepts only normalized, checksum-valid Uno Intel HEX whose SHA-256 matches the confirmation and returns a receipt with no temporary or toolchain paths.
- `firmware.upload` rejects an artifact whose declared compiler identity or version differs from the locally installed Uno build profile before invoking native upload.
- Compiler/core identities and every library pin are canonically hashed into the confirmation action and returned receipt, so changing any manifest field requires a new approval.
- Request-controlled values are never concatenated into a shell command.
- Compiled-simulation firmware is read from a fixed filename inside a private per-request output directory, validated before return, LF-normalized, and removed with its sketch/build directories after reading.
- Adding remote/LAN access requires a new threat model and explicit pairing design; changing only CORS is insufficient.

## Residual risks and out-of-scope attackers

- A malicious process already running as the same operating-system user can call loopback services, inspect process memory, replace Arduino CLI, or access serial ports directly. OS-level compromise is outside this boundary.
- An XSS or supply-chain compromise on an allowed app Origin can obtain a session. The separate local upload confirmation still blocks silent firmware upload, but read/compile/configuration operations remain exposed to that compromised origin.
- Custom Arduino cores, libraries, and Boards Manager packages are third-party code/tools. The agent validates request transport and URLs but does not sandbox Arduino CLI package installation or compilation.
- Hostname-based index URLs can change DNS after validation. Literal private targets are blocked, but complete DNS-rebinding-resistant egress requires a sandbox or network policy outside this zero-cost local helper.
- Firmware approved by the user may still be unsafe for connected hardware. Wiring diagnostics reduce mistakes but are not an electrical safety guarantee.

## Verification checklist

- Origin-policy tests cover exact defaults, configured origins, malformed values, lookalikes, and remote Host rejection.
- RPC-protocol tests cover unknown methods, extra keys, option/control injection, malformed FQBN/core values, and byte/count limits.
- Session tests cover origin scoping, expiry, malformed headers, and WebSocket token parsing.
- Confirmation unit and live-HTTP tests cover exact-action/manifest binding, local-page review tokens, allowlisted-app read/approval rejection, originless POST rejection, local approval, one-time consumption, denial, and expiry.
- URL tests cover protocol, credentials, and local/private literal targets.
- Landing/confirmation rendering tests cover escaping and explicit approve/deny controls.
- Compiler-bridge tests cover exact profile/library discovery, fake-CLI argument arrays, per-request cleanup, normalized valid Intel HEX, bounded execution, and unsupported/mismatched inputs.
- Firmware-upload tests cover strict artifact/body bounds, exact-action confirmation binding, one native `upload -i --verify` argv call, installed-profile checks, private cleanup, no retry, confirmation rendering, client-side source/artifact validation, and receipt substitution.
- Repository tests, typecheck, and production build must pass before release.
