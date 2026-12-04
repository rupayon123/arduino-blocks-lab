# Compiler path evaluation: no-cost AVR firmware

- Status: Accepted for the Checkpoint 6 implementation boundary
- Evaluated: 2026-07-14
- Scope: Arduino Uno (`arduino:avr:uno`) source-to-Intel-HEX compilation
- Cost rule: no paid API, subscription, hosted compute, or metered service may
  be enabled without the owner's separate, explicit approval

## Decision

Use the workspace-pinned, official Arduino CLI toolchain through the local
helper as the first production compiler provider. Keep the compiler boundary
transport-neutral so the same request and artifact can later travel to an
audited self-hosted service or an audited browser-WASM provider.

Under the current zero-out-of-pocket rule:

1. **Quick preview remains the no-install browser path.** It must continue to be
   labeled as an IR preview, not firmware execution.
2. **Local Arduino CLI is the compiled-firmware path.** It has no hosted compute
   bill, uses the user's computer, produces the exact official AVR artifact,
   and also serves physical upload.
3. **Previously compiled artifacts may be cached for offline simulation.** A
   source or toolchain change invalidates the artifact by hash and manifest.
4. **Arbitrary first-time browser compilation is not promised while offline.**
   The UI should explain that the local helper is required instead of silently
   calling a proprietary or chargeable API.
5. **No public compiler service is deployed at the owner's expense.** A
   self-hostable implementation remains an architectural option, but a public
   instance is disabled until donated/sponsored capacity or an explicitly
   approved operating budget exists.
6. **No browser-WASM compiler is adopted yet.** The reviewed options are useful
   proofs, but none currently clears compatibility, maintenance, redistribution,
   mobile performance, and reproducibility gates together.

This tightens, rather than replaces, the service option in
[`ADR-0001`](../adr/0001-firmware-simulation-architecture.md): the adapter stays;
paid or unbudgeted infrastructure does not.

## Local toolchain measured

The measurement used only the repository's wrapper and workspace-local Arduino
configuration. It did not install anything globally, change the user's Arduino
directories, contact a paid service, or upload to hardware.

### Environment

| Item | Measured value |
| --- | --- |
| Host | MacBook Air `Mac16,13`, Apple M4, 10 cores, 16 GB RAM |
| OS | macOS 26.4, arm64 |
| Arduino CLI | 1.5.1 (`01f3d4f2b`, 2026-06-05), native arm64 |
| Board platform | official `arduino:avr@1.8.8` |
| AVR compiler | Arduino-packaged AVR GCC 7.3.0; its macOS executable is x86_64 and ran through the host's translation layer |
| Link/binutils | GNU Binutils 2.26.20160125 |
| Sketch | `packages/avr-simulator/fixtures/BlinkUno` |
| FQBN | `arduino:avr:uno` |

The local extracted footprint is approximately 273 MB: 34 MB Arduino CLI,
24 MB Arduino AVR platform, and 215 MB AVR GCC toolchain. The official package
index records the macOS AVR GCC archive as 36,684,546 bytes before extraction.
This is acceptable for an optional desktop helper, but it is not a reasonable
starting point for a direct static-site bundle.

### Method

Cold runs used a unique build directory and Arduino CLI's `--clean` option,
which the official command reference defines as bypassing cached builds. Warm
runs reused one build directory with an unchanged source and FQBN. Commands ran
through `../work/use-toolchain.sh`, which pins `PATH` and
`ARDUINO_CONFIG_FILE` to this workspace.

Representative command:

```sh
../work/use-toolchain.sh arduino-cli compile \
  --fqbn arduino:avr:uno \
  --clean \
  --build-path /tmp/abl-compiler-eval-cold-N \
  packages/avr-simulator/fixtures/BlinkUno
```

Five clean builds took 2,742.3, 1,728.0, 1,613.8, 1,614.0, and 1,593.7 ms:

| Measurement | Result |
| --- | ---: |
| Clean median | 1,614.0 ms |
| Clean range | 1,593.7–2,742.3 ms |
| Steady cached median | 485.9 ms |
| Steady cached range | 445.5–525.7 ms |
| First non-clean pass after a clean build | 2,942.4 ms |
| Flash usage | 922 of 32,256 bytes |
| SRAM usage | 9 of 2,048 bytes |
| Raw HEX size | 2,611 bytes (CRLF records) |
| Normalized HEX size | 2,552 bytes (LF records) |

The first non-clean pass was not counted as steady warm performance because the
reusable build state was not effective until that pass completed. The following
nine unchanged builds formed the reported cached sample. This matters to the
current helper: it creates and removes a fresh sketch directory for every RPC,
so it currently receives clean-like behavior instead of the measured steady
cached behavior.

After removing carriage returns, a newly generated HEX matched the committed
fixture byte-for-byte with SHA-256:

```text
4b623b22681996596a95018f7b97f783dd943132d99da413fed95192e58ef7e2
```

These timings are a local engineering baseline, not a promise for classroom
computers. The original five golden projects still needed cold/warm measurements on the
lowest supported desktop and iOS test devices.

## Why Arduino CLI remains the compatibility reference

Arduino's platform specification says builds are command recipes that invoke
the selected platform's compiler, archiver, linker, object copier, and size
tools. The official AVR platform currently names `avr-gcc`, `avr-g++`,
`avr-gcc-ar`, `avr-objcopy`, and `avr-size`, with GCC-specific flags including
LTO. Arduino CLI is therefore an orchestrator around a complete platform
toolchain, not a C++ compiler that can be converted to WebAssembly by compiling
only its Go executable.

The official Arduino CLI gRPC schema already exposes useful implementation
precedents: a compile request, progress, diagnostics, a builder result,
executable section sizes, exact platform references, and a build path. Our
product contract stays smaller and transport-neutral, but should map those
fields instead of parsing human-readable console strings where structured data
is available.

Relevant primary sources:

- [Arduino CLI compile command](https://arduino.github.io/arduino-cli/dev/commands/arduino-cli_compile/)
- [Arduino CLI compile gRPC schema](https://arduino.github.io/arduino-cli/dev/rpc/commands/#ccarduinoclicommandsv1compileproto)
- [Arduino platform build specification](https://arduino.github.io/arduino-cli/dev/platform-specification/)
- [Official Arduino AVR `platform.txt`](https://github.com/arduino/ArduinoCore-avr/blob/master/platform.txt)
- [Arduino CLI source and GPL-3.0 license](https://github.com/arduino/arduino-cli)

## Browser-WASM candidates

### 1. AVR GCC and binutils compiled to WebAssembly

This is the closest route to Arduino CLI parity because it preserves the GCC
family and emits AVR objects/HEX. Emscripten can supply an in-memory filesystem
inside a worker, but a real port must package headers, startup objects, linker
scripts, the Arduino core, selected libraries, assembler, linker, and objcopy;
it cannot be only one `avr-g++` file.

The new [`@horang-corp/avr-gcc-wasm` proof of concept](https://github.com/horang-corp/avr-gcc-wasm)
demonstrates this component-by-component approach. Its own README reports about
16 MB of WebAssembly tools plus about 38 MB of generated assets (about 55 MB
uncompressed in the published 0.2.0 package), roughly 40.8 MB peak linear
memory for `cc1plus`, and a larger real browser footprint. It directly drives
`cc1plus`, assembler, linker, and objcopy because the GCC driver depends on
process behavior such as `vfork`.

**Production decision: rejected for now.** As of this evaluation the repository
is a two-month-old proof with four commits. It supports a fixed, product-specific
set of precompiled objects rather than arbitrary Arduino Library Manager
packages. It has no top-level SPDX license; the npm metadata says to consult
third-party notices. Those notices identify GPL compiler artifacts and say a
public distribution should provide corresponding source, local patches, and
reproducible build scripts, but the repository does not include a toolchain
build script for its checked-in WASM binaries. We must not redistribute those
artifacts until that provenance/source gap and all licenses are resolved.

This does prove that an independently built, fully reproducible AVR GCC/WASM
provider is technically possible. It does not prove this package is ready to
be that provider.

Primary sources:

- [Emscripten overview](https://emscripten.org/docs/introducing_emscripten/about_emscripten.html)
- [Emscripten filesystem API](https://emscripten.org/docs/api_reference/Filesystem-API.html)
- [`@horang-corp/avr-gcc-wasm` source and measurements](https://github.com/horang-corp/avr-gcc-wasm)
- [Published package metadata](https://www.npmjs.com/package/@horang-corp/avr-gcc-wasm)

### 2. Clang/LLVM compiled to WebAssembly, targeting AVR

LLVM contains an AVR backend and Clang contains AVR target definitions. Clang
itself can also be built to run under WebAssembly/WASI; the
[`binji/wasm-clang`](https://github.com/binji/wasm-clang) demo proves that
general technique.

**Production decision: rejected for now.** The demo calls itself “alpha
demoware” and its last source push was in 2023. More importantly, replacing the
official AVR GCC recipes with Clang/LLVM is a compiler migration, not packaging:
the official core's GCC flags, LTO, startup objects, libraries, linking, HEX
generation, diagnostics, and binary behavior must all be requalified. There is
no reviewed, pinned browser bundle here that compiles the five Arduino Blocks
Lab golden projects and arbitrary allowed libraries to artifacts matching the
official toolchain.

Primary sources:

- [LLVM AVR backend source](https://github.com/llvm/llvm-project/tree/main/llvm/lib/Target/AVR)
- [Clang AVR target definition](https://clang.llvm.org/doxygen/Basic_2Targets_2AVR_8h_source.html)
- [`binji/wasm-clang`](https://github.com/binji/wasm-clang)

### 3. Arduino CLI itself compiled to browser WebAssembly

**Production decision: rejected as a shortcut.** Even if the Go front end were
built for WebAssembly, the platform specification still requires launching the
compiler and binutils recipe executables. A browser port would therefore need
the same toolchain, process orchestration replacement, filesystem, package
assets, and licensing work as option 1. Compiling only Arduino CLI does not
produce AVR firmware.

### 4. A hosted third-party compile endpoint

The official AVR8js demo sends source to `https://hexi.wokwi.com/build`; it does
not compile Arduino C++ in the browser. The reviewed AVR8js repository does not
provide that service as part of its MIT source.

**Production decision: rejected.** This path does not establish a self-hostable
compiler, guaranteed free access, stable terms, pinned toolchain manifest, data
handling contract, or offline operation. It also creates a dependency the
owner explicitly does not want to pay for.

Primary sources:

- [AVR8js requirement for precompiled machine code](https://github.com/wokwi/avr8js#how-to-use-this-library)
- [AVR8js demo compiler client](https://github.com/wokwi/avr8js/blob/main/demo/src/compile.ts)

## Licensing and redistribution boundary

- Arduino CLI is GPL-3.0. Keep it as a separately invoked tool/provider and
  comply with its license for any distributed binary or modification.
- AVR GCC and GNU binutils have GNU licenses and source-offer obligations when
  distributing modified WebAssembly binaries.
- Arduino core and library assets retain their own per-file/project licenses;
  compiled or prebuilt browser assets need a complete inventory and notices.
- Emscripten is permissively licensed, and LLVM uses Apache-2.0 with the LLVM
  exception, but those licenses do not erase the licenses of compiler inputs,
  core code, or libraries.

No compiler binary or core/library asset is added to the web bundle by this
evaluation. Before any future addition, update
[`dependency-license-inventory.md`](../dependency-license-inventory.md), add
all required notices and corresponding-source instructions, and obtain a
license review. This section records engineering constraints, not legal advice.

## Implemented local compiler path (state as of 2026-08-20)

Contract `1.0.0` is now wired through the product rather than being an adapter
stub. `App.tsx` uses the local-agent adapter and compiled-runtime hook to
discover the pinned Uno toolchain, compile generated source, validate or restore
an exact artifact, and run that artifact in the compiled AVR simulator. The
same artifact identity is carried into the separately confirmed upload flow.

The original integration sequence is implemented as follows:

1. `compiler.describe` and `compiler.compile` are authenticated, versioned
   local-agent RPCs. The legacy sketch compile/upload methods remain separate.
2. Each compile uses private request, build, and output directories. The agent
   reads only the expected regular `Firmware.ino.hex`, validates and normalizes
   it before cleanup, and returns a path-free manifest.
3. Arduino CLI structured output proves the CLI, AVR core, compiler, installed
   pins, and the exact requested external library versions selected for the
   build. Additional platform libraries are covered by the exact core version.
   Missing or different selected-library metadata fails closed; the compiler
   never substitutes or installs a “latest” dependency.
4. Compile request IDs are idempotent within an authenticated session: an
   identical retry joins or reuses the bounded result, while a different
   fingerprint is rejected. Browser cancellation reaches the shared native
   compile only after all joined waiters leave. Abort and timeout terminate the
   compiler process tree with bounded TERM-to-KILL escalation.
5. IndexedDB stores only revalidated artifacts and is bounded to six records of
   at most 384 KiB each, with corrupt, stale-source, wrong-board, and
   dependency-mismatched records removed when possible.
6. `LocalAgentCompilerAdapter` is the active provider for compiled Uno
   simulation. The simulator accepts only a validated contract artifact and
   records the exact artifact/source identity used for execution and upload
   readiness.
7. A seven-project real-CLI/compiled-runtime verifier and focused protocol,
   GPIO, serial, timing, and input-event tests now exist. Fresh release evidence
   is still required on the lowest supported desktop and iOS devices before
   claiming device-wide parity.
8. Self-hosted-service and browser-WASM identities remain extension points only;
   neither a paid endpoint, credential, billing account, nor auto-upgrade path
   is enabled.

One cache boundary remains deliberate: the cache key is versioned and includes
source hash, FQBN, and sorted exact libraries, while the toolchain profile stays
inside the revalidated artifact instead of the lookup key. This allows a
previously validated artifact to simulate offline. Physical upload re-reads the
installed capabilities and rejects compiler, core, profile, or library drift.
If cached simulation must instead require the currently installed profile, the
profile must be added to lookup inputs and capability discovery must precede
cache restore.

## Reconsideration gates for browser compilation

A browser compiler can replace or supplement the local path only after all of
these are demonstrated in CI and on supported phones/tablets:

- complete, reproducible build scripts from pinned upstream sources and hashes;
- a release-ready license/SBOM/source-offer package;
- 100% compile and observable-runtime parity for the seven golden projects;
- a defined, allowlisted library model with exact versions;
- measured compressed transfer, Cache Storage use, worker peak memory, cold and
  warm compile latency on the lowest supported device;
- lazy loading that does not delay the editor, plus progress and cancellation;
- deterministic output or an explained/normalized difference from Arduino CLI;
- no source upload, paid endpoint, account, or network dependency after assets
  are cached; and
- active upstream maintenance with a documented update and vulnerability path.

Until then, presenting an experimental browser compiler as production-ready
would be less honest and less reliable than the local, measured toolchain.
