# Dependency license inventory

This inventory records intentionally introduced runtime dependencies that need
an explicit architecture and redistribution review. It complements package
manager metadata; it is not a replacement for automated transitive-dependency
scanning before a release.

| Package | Pinned version | License | Upstream | Product use | Redistribution action |
| --- | --- | --- | --- | --- | --- |
| `avr8js` | `0.21.0` | MIT | <https://github.com/wokwi/avr8js> | ATmega328P CPU, GPIO, and timer execution in `@abl/avr-simulator` | Preserve its copyright and MIT permission text in `THIRD_PARTY_NOTICES.md`; include that notice in distributed source/bundles. |
| `@wokwi/elements` | `1.9.2` | MIT | <https://github.com/wokwi/wokwi-elements> | Locally bundled, presentation-only hardware web components in Circuit Lab | Preserve its copyright and MIT permission text in `THIRD_PARTY_NOTICES.md`; keep simulation, netlist, and product behavior project-owned. |
| `@blockly/keyboard-navigation` | `3.0.5` | Apache-2.0 | <https://github.com/RaspberryPiFoundation/blockly-keyboard-experimentation> | Keyboard traversal and manipulation inside the Blockly editor | Keep the package's complete `LICENSE` in the generated renderer license inventory, pin the reviewed plugin version, and retain the separate screen-reader limitation disclosure in `docs/accessibility.md`. |
| `electron` | `43.4.1` | MIT | <https://github.com/electron/electron> | Runtime shell for the downloadable desktop build | Keep Electron's `LICENSE` and generated `LICENSES.chromium.html` payload in every desktop distribution. Do not duplicate the multi-megabyte Chromium notice file into the project's concise notice file. |
| `@electron-forge/cli`, `@electron-forge/maker-zip`, `@electron-forge/plugin-fuses` | `8.0.0-alpha.10` | MIT | <https://github.com/electron/forge> | Build-time packaging, ZIP creation, and Electron fuse configuration | Build tooling is not loaded from the packaged ASAR. Preserve its package metadata/license in source installs; the downloadable artifact carries the Electron runtime license payload and the project's explicit notices instead. This prerelease is pinned until Forge publishes a stable line using Electron Packager 20 and Electron Rebuild 4. |
| `@electron/fuses` | `2.1.3` | MIT | <https://github.com/electron/fuses> | Applies the reviewed Electron runtime fuse policy during packaging | Keep it development-only and pinned to the peer-compatible version required by the Forge fuse plugin. |
| Arduino CLI (macOS ARM64) | `1.5.1`, commit `01f3d4f2b` | GPL-3.0 | <https://github.com/arduino/arduino-cli/releases/tag/v1.5.1> | Native CLI used by the packaged desktop helper | Bundle only the official ARM64 release archive verified as SHA-256 `cb952e8c1621c95ef5f1d17831c945e3d0ec5973f89c557a7ec8feb9c4f7d4c9`. Include the exact GPL text and upstream tag snapshot SHA-256 `262fbe874f62677d01eb15593144ca82bd6e7c2d0c00f82aa93949ab12924de6` under `Contents/Resources/arduino-toolchain/`; preserve the provenance disclaimer and v2 manifest. Public redistribution remains unreviewed because the Go dependency source closure is not bundled. |
| Local agent runtime (`express`, `cors`, `ws`, `zod`, and installed transitive dependencies) | Exact lockfile resolution at build time | MIT/ISC as declared per package | npm package metadata recorded in generated inventory | Loopback-only compiler/upload helper bundled into the desktop app | `build-agent-runtime.mjs` fails if an included third-party package has no top-level license/notice file, writes every included notice to `THIRD_PARTY_LICENSES.agent.txt`, and binds a dependency list plus agent SHA-256 into `runtime-manifest.json`. The packaged smoke gate verifies both resources. |
| Web renderer runtime (React, React DOM, Blockly, Monaco, Monaco React, Lucide, Wokwi Elements, AVR8js, JSZip, and emitted transitive packages) | Exact installed versions captured at build time | MIT, ISC, BSD-3-Clause, Apache-2.0, or package-declared terms | npm metadata and emitted Vite/Rollup graph | Packaged desktop renderer and simulation workers | `build-renderer.mjs` inventories actual emitted package modules plus declared web runtime packages, preserves complete top-level license/notice text, and writes a path-free SHA-256 manifest under `Contents/Resources/renderer-licenses/`. |

## Review record

- Registry metadata declares `avr8js@0.21.0` as MIT licensed.
- The published package includes its MIT license text and identifies Uri Shaked
  as the copyright holder for 2019–2025.
- The dependency is pinned exactly in the simulator workspace and resolved by
  the root lockfile.
- `@wokwi/elements@1.9.2` is pinned exactly and is used without an iframe, CDN,
  hosted Wokwi API, account, or simulator dependency. Its elements are visuals;
  they do not provide circuit simulation.
- `@blockly/keyboard-navigation@3.0.5` is pinned exactly, declares Apache-2.0,
  and ships a complete top-level `LICENSE`. It is included both as a declared
  web runtime dependency and an emitted renderer module, so the generated
  renderer notice and manifest preserve its exact license automatically.
- `electron@43.4.1` is pinned exactly for the desktop shell. Electron's framework
  output already includes `LICENSE` and `LICENSES.chromium.html` next to the
  macOS app. Desktop packaging also copies both into `Contents/Resources`, and
  the package smoke gate verifies that those copies remain in the ZIP payload.
- Electron Forge `8.0.0-alpha.10` and `@electron/fuses@2.1.3` are
  development-only build tools. Forge 8 alpha.10 is the first maintained
  upstream Forge release that uses Electron Packager 20's promise-based hook
  API and Electron Rebuild 4; forcing those patched majors beneath stable Forge
  7 would be API-incompatible. Their modules are excluded from the app ASAR,
  while the configured fuse values are applied to the Electron executable
  during packaging.
- Desktop packaging also copies the project's MIT `LICENSE` and
  `THIRD_PARTY_NOTICES.md` into the app's `Contents/Resources` directory. The
  project license is named `ARDUINO_BLOCKS_LAB_LICENSE`; Electron's existing
  `LICENSE` and `LICENSES.chromium.html` are copied there at package time so
  Forge's app-only ZIP retains the complete runtime license payload without
  checking the Chromium notice file into this repository.
- The desktop agent bundle contains project-owned agent/catalog code plus the
  exact npm dependency closure selected by the installed lockfile. Its complete
  generated notice payload lives beside the bundle rather than expanding this
  curated source inventory with dozens of repeated MIT texts.
- The desktop renderer inventory is generated from the production Vite/Rollup
  renderer and worker module graph, rather than the root package's broader
  dependency list. This captures emitted transitive packages and the actually
  imported JSZip dependency without incorrectly pulling Blockly's Node-only
  JSDOM dependency closure into the browser artifact. Declared web runtime
  packages are included as an additional release floor so `monaco-editor`, a
  peer/runtime dependency of the React loader, cannot disappear from notices.
- `blockly@12.5.1` declares Apache-2.0 but its installed npm payload has no
  top-level license or notice file. The generator therefore uses the complete
  `LICENSE` from the official `blockly-v12.5.1` upstream tag, stored at
  `apps/desktop/licenses/blockly-12.5.1-LICENSE`. The override is exact-version
  keyed, so a Blockly upgrade fails closed until its license source is reviewed.
- The generated renderer manifest records the inventory byte length and
  SHA-256, exact name/version/license records, notice filenames, Vite module
  count, and whether each package was emitted or directly declared. It contains
  no absolute build-host paths. Desktop smoke requires the core renderer
  packages and verifies the manifest against the packaged bytes.
- `arduinoToolchain.mjs` accepts only macOS ARM64, downloads the official CLI
  release and exact source snapshot, caps both responses, verifies every pinned
  SHA-256 before extraction, rejects unexpected archive entries, and validates
  the staged executable, license, upstream source snapshot, provenance, and
  manifest before
  replacing the generated resource. A verified cache makes rebuilds offline.
- The v2 manifest deliberately records `scope: upstream-tag-only`,
  `dependencySourceClosureBundled: false`, and
  `publicRedistributionComplianceReviewed: false`. The tag snapshot includes
  `go.mod` and `go.sum`, but not vendored source trees for those Go modules. It
  is not certified as a complete GPL Corresponding Source bundle. This is an
  honest internal-development provenance record, not public-release approval.
- The official CLI executable is native ARM64. The official Arduino AVR core
  and project libraries are intentionally installed later into the learner's
  Arduino data directory, not redistributed in the app. `arduino:avr@1.8.8`
  currently selects Intel `avr-gcc` and `avrdude` binaries on macOS, so a fresh
  Apple Silicon Mac may also require Apple's separately approved Rosetta
  component. The product must never label the Uno core ready until
  `compiler.describe` proves the exact executable profile.
- The packaged manifest distinguishes the official pre-signing executable
  digest (`29bb1cdb3646be8f924f474816c50b66541ee9090a309a1c78d917aff9ab2549`)
  from the nested Mach-O after Forge signs the complete app. Package smoke
  verifies the post-signing executable's exact version/commit, ARM64
  architecture, valid code signature, license/source digests, and the strict
  deep signature on the complete app.

Before adding or upgrading a simulation, visualization, compiler, board-core,
or component-model dependency, update this inventory and
`THIRD_PARTY_NOTICES.md` in the same change.
