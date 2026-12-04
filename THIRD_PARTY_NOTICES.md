# Third-party notices

Arduino Blocks Lab includes third-party open-source software. The project’s MIT
license applies to original Arduino Blocks Lab code; each dependency remains
under its own license.

## AVR8js 0.21.0

Upstream: <https://github.com/wokwi/avr8js>

The MIT License (MIT)

Copyright (c) 2019-2025 Uri Shaked

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## Bundled desktop local-agent runtime

The desktop distribution contains a bundled copy of the Arduino Blocks Lab
localhost agent and its installed npm production dependency closure, including
Express, CORS middleware, ws, and Zod. Their exact names, resolved versions,
declared licenses, upstream metadata, and complete license/notice texts are in
`Contents/Resources/agent-runtime/THIRD_PARTY_LICENSES.agent.txt`. The adjacent
`runtime-manifest.json` binds that inventory to the packaged `agent.mjs`
SHA-256. Arduino CLI has the separate bundled-resource notice below. Board
cores, compiler tools, and Arduino libraries are acquired into the learner's
Arduino data directory and are not included in this agent bundle.

## Arduino CLI 1.5.1 (macOS ARM64 desktop)

Upstream: <https://github.com/arduino/arduino-cli/tree/v1.5.1>

The verified pre-signing input is the unmodified official Arduino CLI 1.5.1
macOS ARM64 executable under GPL-3.0. The packaged development distribution
contains that official code payload re-signed by Forge as part of sealing the
complete app. Its full GPL-3.0 license is at
`Contents/Resources/arduino-toolchain/licenses/arduino-cli-GPL-3.0.txt`. The
exact upstream source snapshot, upstream URLs, release and source SHA-256
digests, commit, platform, architecture, and modification status are at:

- `Contents/Resources/arduino-toolchain/source/arduino-cli-1.5.1-source.tar.gz`
- `Contents/Resources/arduino-toolchain/SOURCE_PROVENANCE.md`
- `Contents/Resources/arduino-toolchain/toolchain-manifest.json`

This is an upstream-tag-only source snapshot. It contains upstream `go.mod`
and `go.sum`, but it does not vendor the Go dependency source closure and is
not certified as a complete GPL Corresponding Source bundle. Public
redistribution compliance has not been reviewed. Do not treat this development
resource or notice as public-release approval.

Forge re-signs the nested executable as part of signing the complete app.
The manifest records the official pre-signing executable digest; package smoke
separately verifies the signed executable's ARM64 architecture, reported version
and commit, signature, license, source archive, and complete app seal.

## Blockly editor media

The editor ships unmodified Blockly 12.5.1 sprites, icons, cursors, and audio
from the npm package’s `media/` directory. The upstream license accompanies
those assets at `blockly-media/LICENSE` in both renderer distributions.

## Bundled desktop renderer runtime

The desktop distribution contains the production web renderer and simulation
workers, including React, React DOM, Blockly, the Blockly keyboard-navigation
plugin, Monaco, the Monaco React adapter, Lucide, Wokwi Elements, AVR8js,
JSZip, and the transitive runtime packages selected by the production
Vite/Rollup build. Their exact names, resolved versions, declared licenses,
selection provenance, and complete top-level license/notice texts are in
`Contents/Resources/renderer-licenses/THIRD_PARTY_LICENSES.renderer.txt`.
The adjacent `renderer-license-manifest.json` binds that inventory to its byte
length and SHA-256. This renderer inventory does not include Electron, the
local-agent runtime, Arduino CLI, board cores, compiler tools, or Arduino
libraries; those have separate notices and redistribution boundaries.

## Wokwi Elements 1.9.2

Upstream: <https://github.com/wokwi/wokwi-elements>

The MIT License (MIT)

Copyright (c) 2020 Uri Shaked

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
