# Release checklist

Arduino Blocks Lab is release-ready only when every applicable gate below has
fresh evidence for the same intended release commit. A passing simulator,
screenshot, development ZIP, or local working tree is not a substitute for a
different gate.

Record command output, commit SHA, host architecture, browser/device versions,
and artifact hashes in the release notes. If a gate cannot run, mark the build
blocked instead of calling it complete.

Finish the desktop browser release first. Qualify the macOS program next and
the iPad version after macOS.

## Source and automated gates

- [ ] The release commit is reviewed, contains no unintended generated files or
  secrets, and `git diff --check` is clean before it is committed.
- [ ] A fresh `npm ci` succeeds with the repository's pinned Node version.
- [ ] Both `npm audit --omit=dev --audit-level=high` and the full `npm audit`
  have no unresolved release-blocking advisory.
- [ ] `npm test`, `npm run typecheck`, and `npm run build` pass from that clean
  install.
- [ ] For Pages, use the browser, helper, shared packages, and root tooling
  scopes in the Pages workflow. Record the full repository audit with
  `npm audit --package-lock-only` from the same lockfile and review any remaining
  findings against the intended release. Qualify the Mac packaging dependencies
  and desktop tests with the Mac build.
- [ ] `GITHUB_PAGES=true npm run build -w @abl/web` passes and the emitted
  service worker contains the complete production asset inventory.
- [ ] The local-agent confirmation HTTP boundary, compiler request
  idempotency/cancellation, exact-artifact validation, upload readiness, and
  electrical-safety regression suites pass.

## Golden project contracts

- [ ] `npx tsx scripts/verify-golden-firmware.mts` compiles and runs all seven
  baseline fixtures, Tone Timing, and Voltage Divider with the pinned Arduino
  CLI, AVR core, compiler, and library versions. Tone Timing checks both
  pitches, the quiet gaps, Reset, and both buzzer wire faults. Voltage Divider
  checks the scheduled resistance change and the resulting ADC sample in both
  simulation engines, plus Reset and the open ground wire.
- [ ] Save/reopen and share-link checks preserve each fixture's board, program,
  wiring, placement, and simulation inputs.
- [ ] Quick Preview and Compiled firmware produce the behavior specified in
  [the golden project contracts](golden-project-contracts.md), including the
  negative fixtures and reset behavior.

## Browser and installable-web gates

- [ ] The landing page, every starter in the project chooser, blank project,
  Build/Wire/Test/Upload flow, dialogs, Blockly keyboard help/recovery, Circuit
  Studio keyboard flow, generated code, and export actions pass in a supported
  desktop browser.
- [ ] The same critical flow passes in a narrow desktop browser window without clipped
  controls, horizontal page overflow, trapped focus, or inaccessible status
  changes.
- [ ] A production install succeeds over HTTPS, reopens offline after the first
  load, and never intercepts localhost-agent traffic.
- [ ] Browser console, page-error, failed-resource, and accessibility checks have
  no unexplained failure.

## Physical Arduino Uno gate

- [ ] `npm run agent:preflight` reports `READY_FOR_REAL_UPLOAD_TEST=1` for a
  recognized USB Uno after the compiler setup build and AVRDUDE startup pass.
- [ ] The exact compiled HEX run in the browser is approved once on the local
  review page and uploaded without recompilation or automatic retry.
- [ ] The upload receipt matches the source hash, firmware hash, Uno FQBN,
  toolchain profile, library pins, and selected port.
- [ ] The supported physical fixtures satisfy the timing and observable
  behavior in the golden contracts. Record any required external test fixture
  and measurement tolerance.
- [ ] Serial open/send/receive/close and disconnect/reconnect behavior release
  the port and never leave the UI claiming a dead monitor is open.

## Desktop distribution gate

- [ ] `npm run desktop:test`, `npm run desktop:make`, and
  `npm run desktop:smoke` pass on every advertised architecture.
- [ ] Runtime, renderer, Electron/Chromium, project, and Arduino CLI license
  payloads are present and hash-verified. Public Arduino CLI redistribution has
  a reviewed GPL Corresponding Source path; the upstream tag snapshot alone is
  not treated as that review.
- [ ] The final app is Developer ID signed, Apple-notarized, stapled, and tested
  after download on a separate supported Mac. Ad-hoc signing is development
  evidence only.
- [ ] The signed artifact hash, architecture, version, signing identity,
  notarization result, first-run hardware preparation, and packaged-agent smoke
  receipt are recorded.

## Publication gate

- [ ] CI passes for the exact intended commit and its generated artifacts.
- [ ] The Pages deployment and any downloadable desktop artifact are published
  only after explicit owner approval.
- [ ] For Pages, run **Verify and Publish Web App** on `main` with the full
  approved commit SHA in `publish_commit`. Pushes, pull requests, and manual
  runs with the field blank only run verification. GitHub Pages must already
  use GitHub Actions as its publishing source.
- [ ] The public URLs are reopened in a clean browser and verified against the
  intended commit/version. Installation, offline reopen, agent pairing, and
  download hashes are rechecked from the published surface.
- [ ] Release notes state supported boards/platforms and remaining limitations
  without upgrading partial, visual-only, or untested behavior into a support
  claim.
