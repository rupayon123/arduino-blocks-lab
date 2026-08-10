# ADR-0003: Local upload agent security boundary

- Status: Accepted for implementation
- Date: 2026-07-14
- Owners: Arduino Blocks Lab maintainers
- Decision scope: browser-to-local-agent compilation, upload, and serial access

## Context

The static web app needs a local Node helper for Arduino CLI and USB access. A loopback HTTP service is attractive to malicious websites because a browser can send requests to localhost even when it cannot read every response. CORS alone is not authorization, and firmware upload changes a physical device under the user's account.

The existing product also needs to stay free, open source, compatible with the GitHub Pages origin, and simple enough for a learner to run with `npm run agent`. There is no account service or paid secret store.

## Decision

1. The helper binds only to the literal IPv4 loopback address `127.0.0.1`. Remote or LAN operation is not configurable.
2. Browser requests must have an exact built-in or explicitly configured Origin. The public GitHub Pages origin and fixed local development origins remain built in. Custom production origins require HTTPS.
3. The client obtains a cryptographically random, in-memory session from `/session`. RPC and WebSocket access require that token and its issuing Origin scope. Sessions expire after 30 minutes and are never persisted.
4. Every RPC method has a strict allowlisted schema with bounded strings, byte sizes, arrays, identifiers, ports, FQBNs, and numeric ranges. Unknown methods and fields fail before dispatch.
5. CLI calls use `execFile` or `spawn` argument arrays with no shell. Sketches are written under a randomly created temporary directory using sanitized filenames, private file mode, and unconditional cleanup.
6. Both upload RPCs require a separate local confirmation. The verified `firmware.upload` challenge shows the firmware SHA-256 and binds approval to the session, exact artifact/source and canonical manifest hashes, compile request, toolchain profile, Uno target, and resolved port. Legacy `sketch.upload` retains its source/dependency binding. Confirmation routes grant no CORS access; approval also requires the exact local-page Origin and a random review token exposed only in that page. Each approval is consumed once; denial or any changed input does not authorize upload.
7. Fixed request/session/RPC/heavy-operation limits, a two-operation concurrency ceiling, bounded WebSockets and serial monitors, process timeouts, and output limits constrain accidental or hostile resource use.
8. Serial control and event delivery are scoped to the paired app Origin. Boards-index URLs require HTTPS and reject credentials and obvious local/private literal targets.
9. The boundary uses only repository code and Node primitives. It adds no telemetry, hosted dependency, paid service, or committed secret.

## Compatibility

`apps/web/src/agentClient.ts` performs the session handshake and renewal transparently. `scripts/agent-preflight.mjs` does the same for command-line readiness checks. The first upload pauses for local approval. A user-initiated second call consumes that approval; native upload itself is never retried automatically. All read, detection, compile, and serial workflows retain their existing app calls.

The verified flow calls `compiler.compile`, simulates the returned Intel HEX, then passes that same validated artifact to `firmware.upload`. Before native upload, the agent re-describes the installed CLI, core, compiler identity/version, and exact library pins and rejects any mismatch with the artifact manifest. It writes the exact HEX to a private temporary file and invokes `arduino-cli upload -p <port> --fqbn arduino:avr:uno -i <file> --verify` without compiling again. Its bounded, path-free receipt repeats the artifact, manifest, and source hashes plus target, port, and toolchain profile.

The agent returns structured `PAIRING_REQUIRED`, `CONFIRMATION_REQUIRED`, `RATE_LIMITED`, and validation errors. The Board panel renders a clear **Review upload** action for `confirmationUrl`, then requires the learner to choose **Upload after approval**; it never retries the native upload automatically. The Board log and local status page also keep the pending approval visible for troubleshooting.

## Consequences

### Benefits

- A random website cannot silently drive Arduino CLI or a connected board.
- A leaked token is short-lived and cannot be replayed from a different Origin.
- Upload always has a human-visible local boundary independent of the hosted app.
- Input and process limits are centralized, testable, and free to operate.
- GitHub Pages and local Vite development continue to work without accounts.

### Costs and limitations

- A physical upload takes an approval plus a second click.
- Browser refresh creates a new in-memory session.
- Allowed-origin compromise can still use non-upload RPC methods.
- Arduino cores/libraries and CLI execution are not sandboxed by this desktop helper.
- LAN/mobile upload remains unsupported and requires a separate design.

## Alternatives considered

### CORS and loopback binding only

Rejected as the complete boundary. It reduces exposure but supplies no revocable session and no physical-action confirmation.

### Fixed token in the repository or browser storage

Rejected because it becomes a reusable secret, is difficult for beginners to rotate, and creates accidental disclosure risk.

### Cloud account pairing

Rejected for this checkpoint because it adds cost, identity data, operational dependence, and a hosted failure mode without improving the local physical confirmation.

### Copy a desktop IDE bridge

Rejected. The project keeps its own small protocol and does not copy proprietary service or simulator source.

## Release verification

- Focused origin, RPC, session, confirmation, URL, rate-limit, and HTML-escaping tests pass.
- The preflight script can create a local-tool session and call status/list RPCs.
- A real exact-artifact upload does not invoke native upload before local approval, never recompiles, invokes the upload command once, and succeeds only once after approval.
- Full tests, workspace typecheck, and production build pass.
