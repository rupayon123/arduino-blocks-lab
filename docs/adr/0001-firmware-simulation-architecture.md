# ADR-0001: Uno firmware simulation and compilation architecture

- Status: Accepted for implementation
- Date: 2026-07-14
- Owners: Arduino Blocks Lab maintainers
- Decision scope: Checkpoint 0 foundation and the IR-to-AVR migration

## Context

Arduino Blocks Lab currently generates Arduino C++ from a typed `ProgramStep`
intermediate representation (IR), while its in-browser simulation interprets
that IR directly. That path is fast and useful for teaching, but it does not
execute the generated sketch. Timers, interrupts, libraries, register access,
and user-edited C++ can therefore behave differently from the simulation.

AVR8js provides an MIT-licensed ATmega328P CPU and peripheral implementation,
but deliberately accepts precompiled machine code rather than Arduino source.
The deployed site is static GitHub Pages, so it cannot execute native
`arduino-cli`. The existing local agent can compile and upload, but requiring
that installation would break the no-install browser experience. A future iOS
client also needs a network-compatible compile boundary instead of a
desktop-only process.

## Decision

### 1. AVR8js is the Uno firmware engine

Use the exact, reviewed `avr8js@0.21.0` release behind a project-owned adapter.
The `@abl/avr-simulator` package owns Intel HEX validation, ATmega328P setup,
clocking, and observable GPIO/peripheral events. It does not own the circuit
netlist, component behavior, visuals, compilation, or product UI.

Run the production firmware engine in a Web Worker so instruction execution
cannot block the editor. The Checkpoint 0 proof runs synchronously only because
it is a small reusable core and a deterministic Node test fixture.

Uno/ATmega328P is the first fidelity target. Nano or Mega support must not be
advertised as firmware simulation until each board has its own tested MCU,
memory, peripheral, and pin-mapping configuration. Physical upload support for
those boards remains independent.

### 2. Compilation uses a versioned adapter and a self-hostable service

Define one transport-neutral compiler contract:

```ts
interface CompilerAdapter {
  compile(request: CompileRequest): Promise<FirmwareArtifact>;
}

interface CompileRequest {
  source: string;
  fqbn: string;
  libraries: Array<{ name: string; version: string }>;
  toolchainVersion: string;
}

interface FirmwareArtifact {
  intelHex: string;
  diagnostics: CompileDiagnostic[];
  manifest: {
    sourceHash: string;
    fqbn: string;
    coreVersion: string;
    libraryVersions: Record<string, string>;
  };
}
```

The no-install web and future iOS clients will use an open-source,
self-hostable compiler service running pinned Arduino CLI/core/library versions
inside an ephemeral sandbox. The static site remains independently hostable;
only compiled-firmware simulation requires this service. Successful artifacts
may be cached by source/toolchain hash so identical public inputs are
reproducible and inexpensive to rebuild.

The existing local agent will implement the same contract for users who prefer
local compilation and for physical upload. Both transports must return the same
artifact schema and diagnostics.

The compiler service is not a general shell. Its implementation must include:

- an FQBN and library allowlist;
- immutable, checksummed toolchain images;
- no network access during compilation;
- CPU, memory, output-size, and wall-time limits;
- per-request temporary storage with deletion after completion;
- request quotas and abuse monitoring without storing sketch source in logs;
- normalized diagnostics that never expose host filesystem paths.

The service deployment and its operating cost are separate from the MIT source
license. Anyone can run the complete open-source stack, but a hosted public
instance still needs capacity and abuse controls.

### 3. Migrate from IR to firmware in measured gates

The existing IR simulator remains available while compiled firmware reaches
feature parity. It must be labeled accurately; it cannot imply that arbitrary
C++ is executing.

1. **Proof:** Execute a committed Arduino CLI Uno Blink HEX fixture in AVR8js
   and assert deterministic `PORTB5` transitions. This repository now satisfies
   that gate.
2. **Adapter:** Add the compiler contract, Web Worker protocol, cancellation,
   structured faults, and cached artifact storage.
3. **Dual-run:** Run the seven golden projects through both the IR runtime and
   compiled AVR runtime. Compare GPIO, timing tolerances, analog input events,
   and serial output in automated tests.
4. **Compiled default:** Make firmware execution the default for supported Uno
   projects after the golden set passes and the UI can explain compile errors,
   unsupported libraries, offline state, pause/reset, and simulation time.
5. **Retire duplication:** Remove the duplicate bench/runtime sources of truth.
   Keep only a deliberately scoped educational preview if it still gives
   instant feedback while compilation is pending.

During the transition, the UI should use distinct names such as “Quick
preview” for IR interpretation and “Firmware simulation” for AVR execution.
Cached firmware may run offline after a successful compile. A never-compiled
arbitrary C++ project must not be represented as firmware-accurate while
offline.

### 4. Circuit behavior remains project-owned

AVR8js is the MCU, not the complete simulator. Arduino Blocks Lab will own the
netlist, breadboard connectivity, voltage/direction rules, component models,
serial bridge, input event scheduling, visual state, and safety diagnostics.
Those layers communicate with the AVR worker through typed, timestamped events.

No Autodesk/Tinkercad or hosted Wokwi implementation, source, UI, assets, or
branding will be copied. Separately licensed open-source packages may be added
only after an inventory and notice update.

## Consequences

### Benefits

- Generated Arduino code and user-edited code can execute on a real AVR model.
- The runner is deterministic and testable without the UI or physical hardware.
- Browser, local-agent, and future iOS clients share one compilation contract.
- The MIT repository remains independent from proprietary simulator services.
- Exact toolchain manifests make firmware results reproducible and debuggable.

### Costs and risks

- The public no-install path adds a sandboxed backend with operational cost and
  a meaningful untrusted-code security surface.
- AVR8js does not supply external component models, circuit solving, or visuals;
  those remain substantial project work.
- The IR and AVR runtimes temporarily coexist, so parity tests and honest UI
  labels are mandatory.
- Uno-first fidelity delays compiled simulation claims for Mega, ESP32, RP2040,
  and arbitrary third-party libraries.

## Alternatives considered

### Keep only the IR interpreter

Rejected as the final architecture because it cannot faithfully execute edited
C++, interrupts, timers, registers, or many Arduino libraries.

### Require the desktop local agent

Retained as an adapter, but rejected as the only compile path because it breaks
the no-install web promise and does not fit iOS.

### Bundle AVR-GCC/Arduino entirely in WebAssembly now

Deferred. This could eventually remove the hosted compile dependency, but no
candidate has yet passed the required maintenance, Arduino-library
compatibility, deterministic packaging, download-size, performance, and license
review. The compiler adapter allows a verified WASM implementation to replace
or supplement the service later without changing the simulator.

### Depend on a proprietary hosted compiler or simulator

Rejected because it would undermine self-hosting, ownership, predictable terms,
and the project's open-source goal.

### Adopt a copyleft full-simulator codebase

Rejected for the current MIT product because it would require a separate
licensing and distribution decision. Such software may still inform an
isolated future advanced-lab evaluation where its license is honored.

## Verification for this decision

- `packages/avr-simulator/fixtures/BlinkUno/BlinkUno.ino` compiles for
  `arduino:avr:uno` using the pinned official core.
- The committed HEX is decoded with record-length, checksum, address-range, and
  EOF validation before execution.
- Automated tests prove repeated runs produce identical HIGH/LOW transitions on
  Uno digital pin 13 (`PORTB5`) with approximately 10 ms intervals.
- Root test, typecheck, and production build commands include the new workspace.
