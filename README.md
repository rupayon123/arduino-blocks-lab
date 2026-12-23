<h1 align="center">Arduino Blocks Lab</h1>

<p align="center">
  <strong>Beginner-friendly Arduino block coding, transparent C++, exact Uno firmware simulation, and safe local USB upload.</strong>
</p>

<p align="center">
  <a href="https://rupayon123.github.io/arduino-blocks-lab/">Live app</a>
  |
  <a href="docs/agent-setup.md">Upload agent</a>
  |
  <a href="docs/offline-web-app.md">Installable web app</a>
  |
  <a href="apps/desktop/README.md">Desktop app</a>
  |
  <a href="ROADMAP.md">Roadmap</a>
  |
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

Arduino Blocks Lab helps a first-time maker move from visual blocks to generated Arduino C++, a virtual circuit, and a real Arduino. It is inspired by the friendliness of LEGO SPIKE and Tinkercad, while keeping the code, firmware identity, and local upload process visible.

For a first classroom session, use the [15-minute Blink teacher and IT pilot](docs/classroom-pilot.md).

## Live web app screenshots

The [public web app](https://rupayon123.github.io/arduino-blocks-lab/) shows the built-in Blink example in the block editor and circuit workspace.

![Blink starter open in the Arduino Blocks Lab visual editor](docs/screenshots/blink-blocks.jpg)

![Arduino Uno circuit workspace with the built-in LED and wiring checks](docs/screenshots/blink-circuit.jpg)

## Start with a working project

Choose **New Project** to see complete examples:

- Blink
- External LED + Resistor
- Button LED
- Servo Knob
- Distance Meter
- Weather LCD
- NeoPixel Glow
- Serial Echo
- Voltage Divider
- Tone Timing

There is also a real blank-project option for learners who want to add the board, parts, wiring, and blocks themselves. The workbench includes Blockly, live Arduino C++ generation, a visual wiring canvas, wiring diagnostics and repair suggestions, guided lessons, build guides, autosave, project files, and shareable project links.

## Two simulator modes

The two simulation choices answer different questions:

- **Quick preview** runs the block program immediately in a deterministic teaching runtime. It is useful while learning and editing, but it is not compiled AVR firmware or a full electrical simulator.
- **Compiled firmware** asks the local agent to compile the generated C++ for `arduino:avr:uno`, validates the returned Intel HEX and toolchain manifest, and runs that exact HEX in the browser's ATmega328P runtime.

The compiled runtime supports run, pause, step, reset, speed control, digital and analog inputs, GPIO state, and timestamped sketch serial output. Button LED exposes the pull-up button as Pressed/Released; Servo Knob reconstructs its commanded angle from real D9 pulses; Weather responds on the compiled DHT22 wire protocol and decodes the real PCF8574/HD44780 I2C stream; NeoPixel decodes every GRB pixel from the real 800 kHz D5 pulse train.

This is deliberately **Uno-first**. The exact firmware path models the Uno CPU, GPIO, ADC, timers/PWM observations, USART, DHT11/DHT22, PCF8574-backed HD44780 LCDs, WS2812/NeoPixel frames, and Arduino Servo command pulses needed by the seven verified starters. It also models ideal, unloaded two-resistor dividers on fixed Uno rails. Arbitrary circuit voltages, current, component damage and breadboard parasitics are outside that model. Nano, Mega, additional boards, broader hardware packs, and Wokwi export remain useful planning/preview paths, but they do not currently have the same exact compiled-firmware fidelity claim.

In **Test → Compiled firmware → Pin timing**, select an Uno header to see its recent digital transitions, pulse widths, cycle frequency, and duty cycle. Duty cycle is the percentage of the last complete cycle the pin spent HIGH. Start with D13 on the Blink example, or select another pin to inspect simulated inputs and outputs. Choose **Compare with** to align an input and output on a shared time axis. Use **Run to edge** to pause on the next rising or falling transition of the selected pin. Use markers A and B to measure elapsed simulated time between two edges. Each selected pin contributes its latest 25 edges to the marker list. Choose **Zoom to markers** to view older selected edges on the waveform. **Lessons → First Blink** opens Quick Preview for an offline edit, test, and export activity. **Lessons → Button Switch** includes a guided timing exercise and a downloadable build guide for classrooms without boards. **Lessons → PWM Duty Cycle** compares two outputs, then lets students edit one to match the other using the local compiler. In compiled Test, use **Queue press** on a virtual button to schedule a repeatable press and automatic release. Export the selected signals as CSV for cycle counts and virtual timestamps, or as VCD for a waveform viewer. VCD time starts at the first retained edge. Pin timing keeps a separate reserve for each pin so busy signals do not overwrite all of a quieter pin’s transitions.

## Compile and upload a real Uno

Real compilation and USB access stay on the learner's computer through the loopback-only agent. Install Arduino CLI, then run the web app and agent together:

```bash
npm install
brew install arduino-cli
npm run dev
```

The web app runs at `http://localhost:5173`; the local agent runs at `http://127.0.0.1:47631`. Open the agent address to see its local status page. More setup and troubleshooting are in [docs/agent-setup.md](docs/agent-setup.md).

The trusted Uno flow is:

1. Choose a starter or build a project, then inspect the generated Arduino C++.
2. Select **Compiled firmware** and compile the exact sketch with the pinned Uno toolchain profile.
3. Run the returned Intel HEX in Circuit Studio.
4. Detect USB ports. A recognized Arduino may be selected automatically; unidentified serial ports stay visibly marked and are never auto-selected. Choose one manually only when you know it is the board.
5. Request upload. The app and agent revalidate the source hash, firmware hash, target, toolchain, libraries, and selected port.
6. Open the agent's local review page and approve the one upload. The approval is bound to that artifact, session, target, and port, is consumed once, and expires; changing any of them requires a new review.
7. Retry from the app to upload the **same validated HEX that the simulator ran**. The exact-artifact path does not silently recompile before upload.

The agent binds to `127.0.0.1` and accepts only explicit app origins. It uses argument-array process execution, bounded requests and output, private temporary files, exact core/library pins, and path-free receipts. If you intentionally host a separate copy, add only that exact origin:

```bash
ABL_ALLOWED_ORIGINS="https://your-site.example,http://localhost:5173" npm run agent
```

Run the hardware preflight after starting the agent:

```bash
npm run agent:preflight
```

`READY_FOR_REAL_UPLOAD_TEST=1` means the paired helper passed the Uno compiler setup build, started AVRDUDE, and detected a recognized Uno on a serial port. The classroom bench test still needs the exact sketch, the selected port, and local upload approval.

## Installable web app and offline boundary

The production HTTP(S) build includes an installable web manifest and a same-origin service worker. Each build injects its complete emitted asset inventory into the finished worker. After one successful online installation, the Build, Wire, Test, generated-code editor, compiled simulator, starter projects, hardware packs, and locally saved project data can reopen offline without first visiting each workspace.

After a successful Uno compile, the browser also keeps a separate, bounded IndexedDB cache of the exact validated firmware artifact. A matching source hash, FQBN, library set, manifest, and Intel HEX can therefore restore Compiled firmware after a reload without contacting the compiler. The cache keeps at most six artifacts, rejects records larger than 384 KiB, deletes corrupt or mismatched entries, and falls back safely when IndexedDB is unavailable. The simulator labels a restoration as **Cached firmware restored**; a later physical upload still asks the local agent to revalidate the installed compiler, core, libraries, source, artifact, board, and port.

Offline installation does not turn the browser into a native compiler or USB driver: a cache miss or first-time firmware compile, board discovery, USB upload, and real serial monitoring still require the agent and installed Arduino toolchain. The service worker never intercepts or caches localhost-agent traffic. Development mode and the Electron renderer do not register the service worker. See [docs/offline-web-app.md](docs/offline-web-app.md) for the two cache boundaries and verification rules.

## Downloadable desktop build

The Electron desktop target bundles the production workbench for macOS ARM64 and loads it from the locked `abl://app` origin. Build and smoke-test its development ZIP with:

```bash
npm run desktop:test
npm run desktop:make
npm run desktop:smoke
```

The ZIP is written to:

```text
apps/desktop/out/make/zip/darwin/arm64/Arduino Blocks Lab-darwin-arm64-0.1.0.zip
```

This is a local development artifact, not a public macOS release. It is not
Developer ID signed or Apple-notarized, and the current build is ARM64-only. It
bundles the secure localhost helper plus the official native ARM64 Arduino CLI
1.5.1 with its GPL license and exact upstream tag source snapshot. That
snapshot does not vendor the Go dependency source closure, so public
redistribution compliance remains unreviewed. In the app, **Prepare
Arduino Uno support** downloads the exact core and project libraries without
Node.js, a repository clone, npm, or Terminal, then proves readiness before
compile. Hosted-web setup remains the separate workflow above. See
[apps/desktop/README.md](apps/desktop/README.md).

## Development and verification

Run the web app and agent:

```bash
npm install
npm run dev
```

Run the full TypeScript, test, and production-build checks:

```bash
npm run typecheck
npm test
npm run build
```

Compile and execute the nine golden Uno projects against Arduino CLI and the AVR runtime:

```bash
npx tsx scripts/verify-golden-firmware.mts
```

That command runs the same compiler bridge as the app and checks the [golden project contracts](docs/golden-project-contracts.md) from the returned HEX. It compares Button LED, Servo Knob, and Voltage Divider against Quick Preview. It requires Arduino CLI plus the pinned AVR core and libraries in [docs/agent-setup.md](docs/agent-setup.md). Set `ARDUINO_CLI` to select the CLI executable. On Apple Silicon, supply the same native GCC and Ctags environment as the desktop helper to test the native toolchain profile.

## Current proof and release boundary

The web build, automated suites, desktop package/smoke checks, and nine-project compile-to-HEX simulator verification can be run in this workspace. **No physical Arduino Uno is currently connected here, so a real USB flash and on-board behavior have not been proved in this workspace.** Plugging in a board and completing the confirmation/upload/device-observation gate is still required.

The current changes have also not been publicly published. The repository contains a GitHub Pages workflow, but a hosted release must be built and verified from the intended published commit. The desktop ZIP now includes the verified Blocks Lab icon and license payloads; it still needs Developer ID signing, Apple notarization, and fresh signed-artifact validation before it can be presented as a public macOS release.

The non-substitutable evidence gates are tracked in
[the release checklist](docs/release-checklist.md). An unavailable hardware,
signing, license, or publication gate is a release blocker rather than a reason
to relabel local development evidence as product signoff.

## Open source and extensions

Arduino Blocks Lab is released under the MIT License. Hardware and lesson packs can add boards, sensors, wiring hints, lessons, and code-generation snippets without changing the editor. See [docs/extension-format.md](docs/extension-format.md), [examples/extensions/soil-moisture-pack.json](examples/extensions/soil-moisture-pack.json), and [examples/extensions/classroom-sensors-pack.json](examples/extensions/classroom-sensors-pack.json).

See [ROADMAP.md](ROADMAP.md) and [CONTRIBUTING.md](CONTRIBUTING.md) for planned work and contribution guidance.
