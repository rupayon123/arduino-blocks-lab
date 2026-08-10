# Roadmap

Arduino Blocks Lab aims to become the easiest serious path from first circuit to real embedded development.

## What We Need To Beat

- LEGO SPIKE: friendly lessons, icon/word/text progression, delightful blocks, strong classroom flow.
- Arduino Cloud Editor: official board upload from browser with Arduino Cloud Agent.
- mBlock: Scratch-style blocks, text coding, extensions, and classroom adoption.
- Tinkercad Circuits: approachable simulation and wiring-first learning.
- Wokwi and similar tools: broad embedded simulation and shareable projects.

## Differentiators

- Real Arduino-first: generated Arduino C++ is the source of truth, not a hidden runtime.
- Any-board path: board targets use Arduino CLI FQBNs, so the platform can grow beyond starter boards.
- Sensor-pack system: components, blocks, libraries, wiring, examples, and lessons can ship as extension manifests.
- Learning ladder: icon-style missions, word blocks, generated C++, and Python/JavaScript previews.
- Public and remixable: no locked classroom ecosystem; contributors can add boards, sensors, and lessons.

## Near-Term Priorities

- Guided Mission Map: expand sequential unlocks, teacher unit plans, and classroom pacing into richer unit tracks, teacher views, and optional custom paths.
- Wiring Canvas: expand the new visual wire rows and breadboard preflight into editable breadboard previews and richer component placement.
- Sensor Pack Gallery: expand the new built-in gallery with more tested community packs.
- Broader Compiled Simulation: build on the delivered exact Uno HEX runtime, DHT22/I2C LCD/WS2812 protocol models, seven golden circuits, and bounded offline artifact restoration with cache-version migration tests and verified Nano/Mega support before making broader board claims.
- Better Upload Bridge: build on the delivered exact-artifact, one-time-confirmed Uno upload path with signed helper installers, first-run diagnostics, and physical-board release fixtures.
- Simulator Interchange: expand the delivered Wokwi project export while keeping third-party simulator compatibility clearly separated from Arduino Blocks Lab's own runtime.

## Larger Bets

- “Explain My Circuit” assistant that checks wiring, code, libraries, and serial output together.
- Classroom mode with local-only rosters first, then optional sync.
- Community lesson marketplace with tests for generated code.
- Continue the accessibility pass beyond the delivered dialog focus lifecycle, circuit keyboard announcements, reduced-motion behavior, and forced-colors styles: validate with VoiceOver, NVDA, and Windows High Contrast; deepen the screen-reader lesson flow; and provide an accessible structured editing path. The bundled upstream Blockly SVG workspace is not currently claimed to support full screen-reader block editing.
- Multi-language progression where Python and JavaScript become runnable for compatible boards.
