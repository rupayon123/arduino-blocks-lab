# Local Agent Setup

The public web app can generate and autosave projects by itself, but real USB upload needs the local agent because browsers cannot directly compile arbitrary Arduino sketches and upload them to serial boards.

The downloadable macOS desktop build already contains and automatically starts
this local agent and a verified native ARM64 Arduino CLI 1.5.1. Desktop users do
not need to clone the repository, install Node.js or npm packages, or keep a
Terminal window open. Choose **Prepare Arduino Uno support** in the app to
install the exact AVR core and current project's libraries, then let
`compiler.describe` prove them. First launch opens the workspace for Quick Preview. **Arduino Blocks Lab → Hardware Setup Status…** runs the full native diagnostic when you need it.

The simplest path after cloning this repo is:

```bash
npm run agent
```

You can confirm the whole local path with:

```bash
npm run agent:preflight
```

The preflight checks that the helper can build a Uno setup sketch, start AVRDUDE, and identify a recognized Uno on a serial port. When it prints `READY_FOR_REAL_UPLOAD_TEST=1`, continue with sketch compilation, firmware verification, and local upload approval in the app.

The launcher installs missing workspace packages on first run, checks whether Arduino CLI is available, and starts the localhost helper. Keep that terminal open while using the public web app. You can also open `http://127.0.0.1:47631/` to see the local helper status page.

On first contact, the web app obtains a short-lived session from the helper. The token stays in browser memory, is scoped to the exact app origin, expires after 30 minutes, and is replaced automatically. It is never written to this repository or browser storage.

## Fastest way to confirm real-board readiness

Run this exact sequence when you want to start hands-on testing:

```bash
arduino-cli version
npm run agent
```

Then in another terminal:

```bash
arduino-cli board list
```

If your board appears, you can return to the running web app and upload from Board → Compile/Upload.

## Browser Access Safety

The agent always binds to `127.0.0.1`; there is no remote-listen option. Browser requests are limited to exact trusted origins and every RPC or events connection needs an ephemeral paired session. The default allowlist is:

- `abl://app` (the packaged desktop renderer only)
- `https://rupayon123.github.io`
- `http://localhost:5173`
- `http://127.0.0.1:5173`
- `http://localhost:4173`
- `http://127.0.0.1:4173`

The agent also allows its own status/confirmation origin on the selected localhost port. Use `ABL_ALLOWED_ORIGINS` only when you intentionally host the web app somewhere else:

```bash
ABL_ALLOWED_ORIGINS="https://your-site.example,http://localhost:5173" npm run agent
```

Configured production origins must use HTTPS. Plain HTTP is accepted only for exact `localhost`, `127.0.0.1`, or `[::1]` development origins. Entries with credentials, paths, queries, fragments, invalid syntax, or non-loopback HTTP are rejected at startup. Custom entries extend—rather than remove—the GitHub Pages and local-development defaults.

The desktop exception is a built-in literal, not a configurable custom-scheme rule. Only `abl://app` is accepted; other schemes, hosts, paths, and lookalikes remain denied.

Boards Manager package indexes must use HTTPS URLs. Credentialed URLs and obvious localhost, link-local, or private-IP targets are rejected.

### Compiled firmware for simulation

The compiled-simulation path is separate from the legacy `sketch.compile` and `sketch.upload` calls. A paired browser first calls `compiler.describe` with no parameters. The response is contract `1.0.0` capability metadata containing the installed Arduino Uno toolchain profile, compiler identity/version, and exact versions of libraries Arduino CLI would select for that FQBN. The agent builds a private probe sketch to check the compiler and reads its identity from the build properties. It removes the temporary build files when the check ends. For the measured workspace, the profile is:

```text
arduino-cli-1.5.1/arduino-avr-1.8.8
```

Callers must use the value returned by `compiler.describe`; they must not assume the measured example is installed on another computer. A library can be sent only as a `{ name, version }` pair copied from the described capability set. The empty library list is valid for sketches such as Blink. Unversioned project library names are not silently resolved or installed by this path.

#### Apple Silicon native Uno pilot

The helper can use the staged native AVR GCC 15.1.0 and Arduino Ctags 5.8-arduino11 for local evaluation on an arm64 Mac. Set both helper environment variables before starting the agent:

- `ABL_NATIVE_UNO_GCC_BIN` is the absolute path to the staged AVR toolchain's `bin` directory.
- `ABL_NATIVE_UNO_CTAGS_DIR` is the absolute path to the directory containing the pinned native `ctags` executable.

Use Arduino CLI 1.5.1, commit `01f3d4f2b`, and the Arduino AVR core 1.8.8 with local Arduino data, downloads, and sketchbook directories for the pilot. The helper validates the exact staged GCC driver and Ctags SHA-256 values and reads GCC's version from the driver. The rest of the staged AVR distribution, including its compiler passes and binutils, must come from the same local toolchain. The helper applies its own overrides to the readiness probe and sketch compile. The browser sends the discovered profile, `arduino-cli-1.5.1/arduino-avr-1.8.8/native-avr-gcc-15.1.0-ctags-5.8-arduino11`, and caches its HEX separately from stock artifacts.

Leave both variables unset for the default Arduino CLI toolchain. The pilot requires an existing staged toolchain.

For the native exact-artifact Uno upload path, also set `ABL_NATIVE_UNO_AVRDUDE_ROOT` to an absolute local directory with this layout:

```text
bin/avrdude
etc/avrdude.conf
lib/libavrdude.5.dylib
lib/libhidapi.0.dylib
lib/libftdi1.2.dylib
lib/libusb-1.0.0.dylib
lib/libusb-0.1.4.dylib
```

Use the original verified AVRDUDE 8.3 arm64 pilot bytes and matching configuration and dylibs. Stage the files themselves, with an executable mode on `bin/avrdude`. The helper pins all seven SHA-256 values. The helper supplies its own library lookup path to this child process. A native artifact requires this uploader configuration and receives the same local approval for the exact HEX and serial port before the programmer can open that device. Immediately before launch, the helper checks that the selected `/dev/cu.*` or `/dev/tty.*` path is still a character device. Manual selection of a local unidentified serial device remains available. The stock path continues to use Arduino CLI.

For preflight integration, `agent.status` reports `unoUploader.kind` as `native-avrdude`, with `version` and `integrity` (`verified`, `invalid`, or `unconfigured`) when a native Uno compiler is configured. The paired response also reports `startup` (`ready`, `failed`, or `not-checked`). Startup is a bounded `--version` invocation with no port or operation. Preflight and Upload use these native fields for the native profile. The stock profile continues to check the Arduino CLI uploader.

The seven golden projects currently pin these Arduino Library Manager identities:

```text
Servo@1.3.0
DHT sensor library@1.4.7
Adafruit Unified Sensor@1.1.15
LiquidCrystal I2C@1.1.2
Adafruit NeoPixel@1.15.5
```

The Libraries action sends each full `Name@version` value as one validated Arduino CLI argument, then calls `compiler.describe` again. A missing or different installed version remains a compile blocker; the app does not turn a successful process exit into an unverified “ready” state.

`compiler.compile` accepts the compiler adapter request directly as its RPC `params`: contract version, bounded request ID, source, lowercase SHA-256 source hash, `arduino:avr:uno`, exact library pins, and exact toolchain profile. The helper verifies the installed CLI/core/libraries without upgrading them, compiles with `execFile` argument arrays into private per-request sketch/build/output directories, validates and LF-normalizes the generated Intel HEX, derives the compiler/core manifest from Arduino CLI structured build data, and removes the directories after reading the artifact. The response contains no absolute host paths.

This production firmware RPC currently supports Arduino Uno only. Unsupported boards, missing or different library pins, mismatched profiles, compiler timeouts, output-limit failures, compile errors, and invalid artifacts return distinct bounded error codes. `sketch.compile` and `sketch.upload` retain their existing compatibility behavior, including optional core/library preparation; the stricter firmware RPC never installs or upgrades dependencies.

### Upload the exact simulated firmware

The verified product path uses `firmware.upload`, not legacy `sketch.upload`. Before calling the agent, `apps/web/src/firmwareUploadAdapter.ts` recomputes the generated-source SHA-256, validates the compile manifest and Intel HEX, and recomputes the exact firmware SHA-256 used by the simulator. The bounded RPC sends the artifact and identities but not a duplicate copy of the Arduino source.

The agent independently checks the strict artifact schema, Intel HEX record lengths/checksums/EOF, exact firmware SHA-256, source identity, Uno FQBN, compiler/core manifest, installed Arduino CLI/core/compiler profile, and exact library pins. A declared compiler or compiler-version mismatch fails before native upload. After one-time approval it writes only that validated HEX to a private temporary file and runs exactly one argument-array command:

```text
arduino-cli upload -p <port> --fqbn arduino:avr:uno -i <private.hex> --verify
```

This path never recompiles, installs, or upgrades anything. It has one bounded native upload attempt, always removes its temporary directory, and returns a path-free receipt naming the request ID, firmware hash, canonical manifest hash, source hash, Uno target, port, and toolchain profile. The manifest hash includes compiler/core identities and every exact library pin. A timeout or disconnected response is not retried automatically because the board's physical state may be ambiguous.

### Upload confirmation

Physical upload is the one action that changes a connected board, so it requires a local one-time approval:

1. Click **Upload** in Arduino Blocks Lab.
2. The first request stops before upload and creates a five-minute confirmation. The exact-artifact path performs no compilation or installation at all.
3. Open the URL shown in the Board log, or open `http://127.0.0.1:47631/` and choose **Review upload**.
4. Check the request, FQBN, USB port, and—in the verified path—the full firmware SHA-256, then choose **Approve one upload** or **Deny**.
5. Return to the app and click **Upload** again.

For `firmware.upload`, approval is bound to the paired session plus the exact firmware hash, source hash, compile request ID, toolchain profile, Uno target, and resolved USB port. Legacy `sketch.upload` retains its source/dependency binding. Approval is consumed once. Changed firmware, source, toolchain, board/port, agent restart, denial, or expiry requires a new approval. A confirmation never uploads by itself.

Approval cannot be submitted by the hosted app. Confirmation routes do not grant CORS access, and the POST requires both the local agent page's exact Origin and a random review token rendered only into that local page. Cross-origin fetches and forms are rejected even if they know the public confirmation URL.

## macOS web-development helper

```bash
brew install arduino-cli
git clone https://github.com/rupayon123/arduino-blocks-lab.git
cd arduino-blocks-lab
npm run agent
```

For the downloaded macOS ARM64 app, use the bundled CLI and choose **Prepare
Arduino Uno support**; do not run the web-development commands above. The app
starts and stops its helper itself. Its exact core/library preparation needs an
internet connection once. Because Arduino's official macOS AVR compiler and
uploader are currently Intel binaries, Apple may separately request Rosetta on
a fresh Apple Silicon Mac. The app keeps Uno core readiness blocked unless the
compiler actually answers.

## Windows

1. Install Node.js 20.19 or newer.
2. Install Arduino CLI from the official Arduino CLI releases or with a package manager.
3. Run:

```powershell
winget install ArduinoSA.CLI
git clone https://github.com/rupayon123/arduino-blocks-lab.git
cd arduino-blocks-lab
npm run agent
```

## Linux

1. Install Node.js 20.19 or newer.
2. Install Arduino CLI.
3. Add your user to the serial port group if needed, usually `dialout`.
4. Run:

```bash
curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sh
git clone https://github.com/rupayon123/arduino-blocks-lab.git
cd arduino-blocks-lab
sudo usermod -a -G dialout $USER
npm run agent
```

## How Board Support Works

Arduino Blocks Lab compiles and uploads using Arduino CLI FQBNs, such as:

```text
arduino:avr:uno
arduino:avr:nano
arduino:avr:mega
```

The web app derives the board core from the first two FQBN parts. For example, `arduino:avr:uno` uses the `arduino:avr` core. Use the Board panel's Core button to prepare that core before class, or let compile/upload prepare it automatically when needed.

Some board families need an extra Boards Manager package index before Arduino CLI can find their core. The Board panel can add common package indexes for ESP32, ESP8266, Pico/RP2040, and Adafruit boards, or you can paste a custom package JSON URL. The agent saves these with:

```bash
arduino-cli config add board_manager.additional_urls <package-json-url>
arduino-cli core update-index
```

When you compile or upload, the agent prepares the matching core and project libraries before running `arduino-cli compile` or `arduino-cli upload`.

For third-party boards, add the package index first, then search for or paste the board FQBN into the app.

The Board panel in the web app shows an upload readiness checklist before compile/upload. It checks the local agent, Arduino CLI, Boards Manager package index, FQBN target, board core, USB port, required libraries, and wiring diagnostics so beginners can fix setup issues before seeing raw compiler output.

The same panel includes Connection Doctor. It watches the current setup state and recent compile/upload messages, then turns common failures into a likely cause and a next action:

- Missing headers or library errors point learners to the Libraries button.
- Invalid FQBN errors point learners back to board target search.
- Missing third-party board package indexes point learners to Add index.
- Missing platform or board-core errors point learners to Prepare core.
- USB permission, access denied, or busy-port errors point learners to port setup help.
- `avrdude`, sync, timeout, or no-device upload errors point learners to board target, port, cable, and reset checks.
- Generic compile errors point learners to the Arduino C++ view so the generated sketch stays visible.

The same panel also includes a serial console. Choose a baud rate, open Monitor, then send commands with no ending, newline, carriage return, or both NL + CR. The agent passes the baud rate to Arduino CLI monitor with `--config baudrate=<value>`.

Serial monitor events and writes are scoped to the paired app origin. RPC bodies, sketches, library lists, serial writes, concurrent CLI work, sessions, sockets, and request rates all have fixed local limits; limit failures return a clear error and `Retry-After` where applicable.

## Local Status Page

When the agent is running, `http://127.0.0.1:47631/` shows a friendly status page with:

- the helper port,
- Arduino CLI readiness,
- links back to the public web app and setup guide,
- the health JSON endpoint,
- the RPC and events endpoints used by the web app.

## Troubleshooting

- If the downloaded desktop app says the agent is offline, reopen it and run
  **Arduino Blocks Lab → Hardware Setup Status…**. For the hosted web app or a
  source checkout, run `npm run agent` from the repo folder.
- If the app says pairing is missing or expired, click **Check agent** again. The in-memory session will be recreated; do not paste a token into the app or save one in a file.
- If upload says approval is required, use the local status page to approve the exact pending upload, then click **Upload** again.
- If a confirmation is missing or expired, request upload again. Nothing was written to the board.
- If the downloaded macOS ARM64 app says its bundled Arduino CLI is not ready,
  reinstall that desktop build. For the hosted web app or a source checkout,
  install `arduino-cli` and make sure it is on your `PATH`.
- If a third-party board does not appear in search, add its Boards Manager package URL in the Board panel, then search again.
- If a board is not detected, try another USB cable and confirm the board appears in Arduino IDE or `arduino-cli board list`.
- If upload fails on Linux, check serial permissions.
- If a library fails to install, confirm the library name is available through Arduino Library Manager.
- If Connection Doctor shows an `avrdude` sync issue, confirm the board target and port match the actual board, reconnect USB, then try reset right before upload.

The maintained threat model is in [`docs/security/local-agent-threat-model.md`](security/local-agent-threat-model.md). The security-boundary decision is recorded in [`docs/adr/0003-local-agent-security-boundary.md`](adr/0003-local-agent-security-boundary.md).
