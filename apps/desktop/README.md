# Arduino Blocks Lab desktop

This workspace packages the production Arduino Blocks Lab workbench as a downloadable macOS ARM64 Electron app. It uses Electron 43.4.1 and Electron Forge 8.0.0-alpha.10 with the portable ZIP maker. Forge 8 remains a prerelease, but it is the maintained upstream line that composes with the patched Electron Packager 20 and Electron Rebuild 4 APIs; the latest stable Forge 7 line still requires their vulnerable predecessor majors. A DMG maker is intentionally not included in this development build because its current transitive image parser has unresolved security advisories.

The desktop app contains the same discoverable starters, blank-project path, generated Arduino C++, Circuit Studio, quick preview, and exact compiled Uno HEX simulator as the web build. It bundles both the renderer and the production localhost agent. The app starts that helper automatically, verifies it through `health`, `agent.status`, and `compiler.describe`, and closes the helper when the app quits. A repository clone, npm install, and separately running Terminal window are no longer required for the downloaded desktop app.

The macOS ARM64 app bundles the official native Arduino CLI 1.5.1 executable,
its GPL-3.0 license, and the exact upstream source snapshot. The in-app
**Prepare Arduino Uno support** flow downloads and verifies
`arduino:avr@1.8.8` plus the current project's exact library pins. A learner
does not need Node.js, a repository clone, npm, or Terminal. Virtual block
coding and simulation remain available before or during hardware preparation.

## Run and package

From the repository root:

```sh
npm run desktop:test
npm run desktop:start
npm run desktop:package
npm run desktop:make
npm run desktop:smoke
```

`desktop:start`, `desktop:package`, and `desktop:make` first prepare the pinned
Arduino CLI resource under the ignored
`apps/desktop/generated/arduino-toolchain/` directory. Preparation verifies the
official release archive, native ARM64 executable, GPL text, exact source
archive, and source-provenance manifest before Forge can copy or sign anything.
The commands then rebuild the web app with relative asset paths into the
ignored `apps/desktop/renderer/` directory, generate its deterministic license
inventory, and bundle the production agent and its npm dependency notices under
`apps/desktop/generated/agent-runtime/`. Forge writes packaged apps and
distributables under the ignored `apps/desktop/out/` directory.

When the checkout volume has limited space, use a writable build volume for
Forge's temporary files and output. Set both paths before running the usual
command so the app can also be signed on that volume.

```sh
build_volume=/Volumes/ABLBuild
mkdir -p "$build_volume/tmp" "$build_volume/out"
TMPDIR="$build_volume/tmp" ABL_DESKTOP_ARTIFACT_DIR="$build_volume/out" npm run desktop:package
npm run desktop:smoke -- "$build_volume/out/Arduino Blocks Lab-darwin-arm64"
```

`ABL_DESKTOP_ARTIFACT_DIR` accepts an absolute path. The project continues to
generate the renderer, agent and toolchain resources in the checkout. A RAM
disk can serve as the build volume. Copy the verified app to persistent
storage before ejecting it.

On macOS ARM64, `npm run desktop:make` creates:

```text
apps/desktop/out/make/zip/darwin/arm64/Arduino Blocks Lab-darwin-arm64-0.1.0.zip
```

Run `npm run desktop:test` to check the custom protocol and security policy, then `npm run desktop:smoke` after `desktop:make` to verify and launch-check the packaged application. The ZIP is suitable for local development/demo transfer, subject to the development-signature boundary below.

The packaged app includes the project license as
`ARDUINO_BLOCKS_LAB_LICENSE`, `THIRD_PARTY_NOTICES.md`, and the Arduino Blocks
Lab macOS icon under `Contents/Resources`. Electron's own `LICENSE` and
`LICENSES.chromium.html` files are copied from the installed Electron
distribution into the same directory so they remain inside Forge's app-only
ZIP without duplicating the Chromium notices in source control. The smoke gate
rejects a package if any of those files are missing, the Chromium notice
payload is unexpectedly truncated, or the active bundle icon bytes do not
match the approved app icon. The ICNS asset is generated from
`apps/web/public/app-icon.svg` so the web and desktop products keep the same
visual provenance.

`Contents/Resources/agent-runtime/` contains the production agent bundle, a
SHA-256 manifest, and a generated license inventory for every installed npm
dependency instance included in that bundle. The release smoke gate verifies
the bundle hash, imports it through the packaged Electron main process on an
isolated loopback port, requires a successful helper health check, and proves
from the packaged renderer that the same port completes health, session, and
`agent.health` RPC requests. It then requires a nonce-bound receipt proving the
owned server stopped and the smoke BrowserWindow was destroyed, followed by
three consecutive raw-TCP connection refusals on that exact port. If Chromium's
test fixture does not exit during its short grace period, the harness reaps only
the detached fixture process group and reports
`browser-exit=forced-smoke-fixture`; that label is not a claim of a natural app
exit. The smoke gate always runs the packaged CLI and proves its exact version,
commit, ARM64 architecture, license/source hashes, and signature. When the exact
Uno core is already present in the test account, it also requires a successful
packaged `compiler.describe` handshake.

`Contents/Resources/arduino-toolchain/` contains Arduino CLI 1.5.1, the full
GPL-3.0 text, exact upstream tag source snapshot, source-provenance disclaimer,
and an exact hash/source manifest. The snapshot includes upstream `go.mod` and
`go.sum`, but not the vendored Go dependency source closure. It is not certified
as a complete GPL Corresponding Source bundle, and public redistribution
compliance has not been reviewed. Forge signs the complete bundle after copying resources;
the manifest intentionally names the official executable's pre-signing digest,
while smoke separately proves the packaged executable and the complete app
seal.

`Contents/Resources/renderer-licenses/` contains the renderer's complete
generated third-party license text and a manifest binding its SHA-256, byte
length, Vite module count, exact package versions, and selection provenance.
The source of truth is the emitted renderer/worker graph plus declared web
runtime packages (including Monaco, whose React loader treats it as a runtime
peer). The smoke gate requires React, React DOM, Blockly, Monaco, the Monaco
React adapter, Lucide, Wokwi Elements, AVR8js, and JSZip, and rejects missing,
truncated, hash-mismatched, or host-path-bearing inventories. This inventory
does not cover Electron, the bundled local agent, Arduino CLI, board cores,
compiler tools, or Arduino libraries; each has the separate boundary described
in the dependency inventory.

## Arduino workflow

The downloaded desktop app starts and checks the identity of its local helper automatically. Build and Quick Preview open without waiting for a Uno compiler check. Compiled firmware checks the local toolchain when it needs a fresh build. Upload and Hardware setup can verify it explicitly. **Arduino Blocks Lab → Hardware Setup Status…** runs the native diagnostic, and **Open Local Helper Status** opens the verified helper's status page.

The packaged app pins its helper to the bundled Arduino CLI. From the Board
panel or Hardware setup, choose **Prepare Arduino Uno support**. The app updates
the official package index, requests the exact AVR core and current project
libraries, then calls `compiler.describe`. It shows ready only when that final
proof reports `arduino-cli-1.5.1/arduino-avr-1.8.8` and every required library
at its exact version.

The core and libraries require an internet connection on first preparation and
are stored in the learner's normal Arduino data directory. Arduino's current
official macOS AVR compiler and uploader are Intel binaries; on a Mac that does
not already have Rosetta, Apple may require a separate one-time system approval.
The app cannot silently install that OS component and will keep core readiness
blocked until the compiler actually answers. See [the local agent setup
guide](../../docs/agent-setup.md) for USB and hosted-web setup boundaries.

For the trusted Uno path, the agent compiles generated C++ to a validated Intel HEX artifact and Circuit Studio runs that exact artifact. Upload revalidates and sends the same HEX rather than recompiling it. The first upload request stops at a local review page; approval is one-use and bound to the artifact, toolchain manifest, paired session, Uno target, and selected port.

Board discovery automatically selects only recognized Arduino devices. Other serial ports remain labeled as unidentified and require an intentional manual choice. This protects common system/debug ports from being treated as an Arduino merely because they exist.

## Security boundary

- The renderer is loaded only from packaged assets through the exact `abl://app` custom origin. It does not use `file://` or a remote website.
- The renderer has context isolation and Chromium sandboxing enabled. Node integration, worker Node integration, webviews, insecure content, experimental features, and preload bridges are disabled.
- Navigation, redirects, child windows, webviews, browser permissions, and non-allowlisted network resource types are denied.
- Content Security Policy permits scripts only from the packaged origin. HTTPS is available only as a data connection for validated classroom pack imports; the Arduino helper is limited to the validated loopback HTTP/WebSocket endpoint configured for that desktop launch.
- Forge disables Electron's Run-as-Node, Node options, and CLI inspector fuses and requires the packaged ASAR plus embedded integrity validation.

The local Arduino agent includes the exact `abl://app` renderer in its explicit origin/session policy. No other custom-scheme origin is accepted, so compile, upload, and serial requests can use the same paired loopback helper without widening the browser allowlist.

The production web service worker is intentionally disabled for `abl://app`: Electron already loads bundled local assets, while agent traffic stays outside any web cache.

## Release gate

Local packages are development artifacts. After Forge updates resources and flips Electron fuses, it applies a fail-closed ad-hoc signature to the complete app bundle. The smoke gate requires that bundle to pass strict, deep `codesign` verification and confirms that it launches. This proves archive integrity, not publisher identity: the app has no Developer ID team, is not notarized, and is expected to be rejected by Gatekeeper. The current package is macOS ARM64 only. A production app icon is included and smoke-verified.

A public macOS download still requires Developer ID signing, Apple notarization, and fresh validation of the signed artifact. No signing credentials or publishing steps are configured here, and this workspace has not published the ZIP. No physical Arduino Uno is connected in this workspace either, so package smoke tests do not constitute proof of a real USB flash or on-board behavior.
