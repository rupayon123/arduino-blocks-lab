# Uno Blink firmware fixture

`BlinkUno.ino.hex` is generated from `BlinkUno.ino` with Arduino CLI and the
official `arduino:avr@1.8.8` core:

```sh
arduino-cli compile \
  --fqbn arduino:avr:uno \
  --output-dir /tmp/abl-blink-uno-build \
  packages/avr-simulator/fixtures/BlinkUno
tr -d '\r' < /tmp/abl-blink-uno-build/BlinkUno.ino.hex \
  > packages/avr-simulator/fixtures/BlinkUno/BlinkUno.ino.hex
```

The committed HEX fixture makes the AVR8js proof deterministic and keeps the
normal JavaScript test suite independent from a locally installed Arduino
toolchain. The normalization step removes the Arduino CLI output's platform
line endings. Regenerate the fixture whenever its source or pinned core changes.

Expected SHA-256 for the committed fixture:

```text
4b623b22681996596a95018f7b97f783dd943132d99da413fed95192e58ef7e2  BlinkUno.ino.hex
```
