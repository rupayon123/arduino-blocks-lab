# ADR-0002: Platform boundaries for web, macOS, and iPadOS

- Status: Accepted for incremental implementation
- Date: 2026-07-14
- Owners: Arduino Blocks Lab maintainers
- Decision scope: the desktop browser release, then macOS, then iPadOS

## Context

Arduino Blocks Lab is a React/Vite browser application today. Project state,
downloads, clipboard operations, URL navigation, and the desktop Arduino helper
are called directly from browser globals. The core project schema, catalog, and
code generator are already platform-neutral, but the application shell cannot
yet be packaged safely for iPadOS without browser-specific behavior leaking into
project and simulation logic.

The product plan finishes the desktop browser product first and then qualifies
the macOS program. The subsequent iPadOS work can reuse the shared application
in a Capacitor shell. A native rewrite would duplicate Blockly, circuit editing,
simulation, lessons, and project-migration work.

## Decision

### 1. Platform services use typed interfaces

The application will access environment capabilities through `AppPlatform` and
focused contracts under `apps/web/src/platform/`:

- `StorageGateway`
- `FileGateway`
- `ClipboardGateway`
- `NavigationGateway`
- `AppLifecycleGateway`

Compilation and board communication will receive their own transport-neutral
contracts when the AVR compiler adapter and local-agent hardening begin. Those
contracts must describe product operations, not expose raw browser or native
APIs.

The browser implementation preserves current behavior. Tests use in-memory
adapters. The later Capacitor implementation can use native Preferences,
Filesystem, Share, App lifecycle, and purpose-built board plugins without
changing schema, lessons, or simulator code.

### 2. Persistent project access is asynchronous

`ProjectStore` is asynchronous even though browser `localStorage` is
synchronous. Mobile storage and Files operations are asynchronous, and the
product should have one persistence model instead of hiding platform timing
differences.

The UI migration will use a short bootstrap/loading state, then render the
validated project. Autosave will be ordered, failure-aware, and lifecycle-safe.
Corrupt storage returns no project and preserves a recoverable error path rather
than crashing the application.

### 3. Core logic remains environment-independent

The following layers must not import DOM, browser, Node, Capacitor, or Swift
bindings:

- project schema and migrations;
- catalog and extension validation;
- Arduino code generation;
- circuit netlist and electrical rules;
- component behavior models;
- deterministic simulation clock and worker protocol.

Only adapters may call `window`, `document`, `navigator`, filesystem APIs,
network transports, or native plugins.

### 4. Mobile packages local web assets

The future Capacitor build will package the compiled application and core lesson
assets locally. It will not be a shell that loads the production website. The
mobile build will add native project persistence, Files import/export, sharing,
lifecycle restoration, safe-area behavior, and offline simulation.

Downloaded extension packs remain declarative, versioned, and schema-validated.
They may not contain executable JavaScript, WebAssembly, or native plugins.

### 5. Hardware upload remains a separate transport

The current desktop agent is a loopback Node service and cannot run unchanged
inside iPadOS. The initial iPad product therefore supports learning, project
authoring, and simulation. A later hardware milestone must prove one secure
transport—such as an explicitly paired desktop LAN bridge or a selected
BLE/Wi-Fi board—before iPad upload is advertised.

## Migration sequence

1. Add contracts, browser adapters, in-memory storage, and characterization
   tests.
2. Route file saves, clipboard, navigation, and imports through `AppPlatform`.
3. Bootstrap project state through `ProjectStore` and move autosave to the
   asynchronous contract.
4. Extract compiler and board bridges from direct local-agent calls.
5. Finish the browser release and then qualify the macOS program.
6. After macOS qualification, keep the worker and its assets compatible with
   the locally packaged iPad build and add the Capacitor shell.

## Consequences

### Benefits

- The three platforms share one product implementation and project format.
- Platform behavior can be tested without browser globals.
- Storage, lifecycle, and file failures become explicit product states.
- The simulator remains portable to workers and native web views.
- Native integrations can be added without coupling the core to Capacitor.

### Costs

- Initial browser code becomes slightly more abstract.
- Asynchronous bootstrap and autosave require visible loading/error states.
- The application temporarily contains direct browser calls while each path is
  migrated behind the new contracts.
- Hardware upload on iPadOS needs a separate security and feasibility decision.

## Verification

- Memory-backed storage and project round-trip tests pass.
- Browser adapters typecheck without entering core packages.
- Each migrated operation gains an adapter-level or application-level test.
- The final web release must work with the browser adapters only.
- The later iPadOS proof must pass the seven golden projects, lifecycle recovery,
  offline simulation, native import/export/share, and physical-device checks.

## References

- <https://capacitorjs.com/docs/ios>
- <https://capacitorjs.com/docs/ios/spm>
- <https://capacitorjs.com/docs/apis/preferences>
- <https://capacitorjs.com/docs/apis/filesystem>
- <https://capacitorjs.com/docs/apis/share>
- <https://developer.apple.com/app-store/review/guidelines/>
