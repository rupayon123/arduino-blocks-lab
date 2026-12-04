# Golden project contracts

These projects are the Arduino Blocks Lab version-one release fixtures. A
project passes only when its saved document, generated sketch, browser
simulation, compiled-firmware simulation, lesson checks, share/reopen flow, and
supported physical Uno result agree with this contract.

All electrical behavior is an educational approximation. Unless a project says
otherwise, the reference board is an Arduino Uno at 5 V and serial runs at 9600
baud.

## 1. Built-in Blink

- **Parts:** Uno built-in LED (`LED_BUILTIN`, D13). No external wiring.
- **Program:** set the LED HIGH for 1000 ms, then LOW for 1000 ms, repeatedly.
- **Visible result:** the LED alternates on/off with a 2000 ms period.
- **Accepted timing:** each edge occurs within 2 ms in deterministic simulation
  and within 50 ms in the physical smoke fixture.
- **Lesson success:** at least two complete on/off periods are observed.
- **Failure fixtures:** unsupported board LED mapping, missing output mode, a
  runaway zero-delay loop, and stale firmware after a failed compile.

## 2. External LED and resistor

- **Parts:** red LED, 220 ohm resistor, breadboard, and jumpers.
- **Wiring:** D8 → resistor → LED anode; LED cathode → GND. The resistor may be
  placed on either side of the LED as long as it remains in series.
- **Program:** set D8 HIGH for 500 ms, then LOW for 500 ms, repeatedly.
- **Visible result:** the external LED blinks with a 1000 ms period.
- **Lesson success:** the editor identifies the complete series path and the
  simulation observes at least two complete periods.
- **Failure fixtures:** missing resistor, resistor outside the series path,
  reversed LED, missing ground, direct D8-to-GND short, and a loose wire end.
- **Required repair:** each failure points to the relevant part/net and offers
  one concrete repair without opening Advanced settings.

## 3. Push button controls LED

- **Parts:** momentary pushbutton, red LED, 220 ohm resistor, breadboard, and
  jumpers.
- **Wiring:** button between D2 and GND; D2 uses `INPUT_PULLUP`. D8 → resistor →
  LED anode; LED cathode → GND.
- **Input behavior:** released reads HIGH; pressed reads LOW.
- **Output behavior:** LED is off when released and on while pressed.
- **Lesson success:** press and release each produce the expected input and LED
  transitions from the same runtime state. During Quick Preview Run, Execution
  Trace records the initial output and each subsequent change.
- **Failure fixtures:** floating input, button wired to 5 V while configured for
  pull-up, output/input pin conflict, missing LED resistor, and missing shared
  ground.

## 4. Potentiometer controls servo

- **Parts:** 10 kΩ potentiometer, small hobby servo, breadboard, and jumpers.
- **Wiring:** potentiometer outer terminals to 5 V and GND, wiper to A0; servo
  signal to D9, power to 5 V, and ground to the shared ground net.
- **Input behavior:** the knob exposes a deterministic ADC value from 0 to 1023.
  If both outer terminals share GND, A0 is fixed at 0. If both share 5 V, A0 is
  fixed at 1023. Test shows the wiring repair in place of the slider.
- **Output behavior:** ADC values map monotonically to servo angles from 0 to
  180 degrees. Simulation clamps values outside the valid range.
- **Accepted parity:** simulated and physical reference angles remain within
  3 degrees after settling; timing jitter is not treated as angular error.
- **Lesson success:** minimum, midpoint, and maximum knob positions result in
  approximately 0, 90, and 180 degrees. During Quick Preview Run, Execution
  Trace retains the change when the knob stays at its new position.
- **Failure fixtures:** wiper disconnected, power/ground reversed, missing
  shared ground, signal on an unsupported pin, and an explicitly unsupported
  high-current servo assumption.

## 5. HC-SR04 distance meter

- **Parts:** HC-SR04 ultrasonic sensor, breadboard, and jumpers.
- **Wiring:** VCC to 5 V, GND to GND, Trig to D6, and Echo to D7.
- **Input behavior:** Test exposes a target-distance control from 2 to 400 cm.
- **Output behavior:** the sketch emits a trigger pulse, measures echo duration,
  and prints `distance_cm: <value>` at most once every 250 ms.
- **Accepted parity:** 2–200 cm readings remain within the larger of 2 cm or 3%
  of the reference fixture; out-of-range/no-echo is explicit and never shown as
  a believable distance.
- **Lesson success:** moving the target nearer and farther changes the serial
  value in the same direction and the serial check consumes the displayed
  runtime event.
- **Failure fixtures:** swapped Trig/Echo, missing power or ground, Trig/Echo
  shorted together, no echo, out-of-range target, and unsupported voltage
  assumptions on non-Uno targets.

## 6. DHT22 weather LCD

- **Parts:** DHT22 sensor and 16×2 LCD with a PCF8574 I2C backpack at address
  `0x27`.
- **Wiring:** DHT22 data to D4; LCD SDA to A4 and SCL to A5; both parts to the
  shared 5 V and GND rails.
- **Input behavior:** the deterministic fixture starts at 22 °C and 45% relative
  humidity. The learner can move labeled temperature (-40..80 °C) and humidity
  (0..100% RH) controls; Quick Preview and the compiled DHT22 single-wire timing
  protocol must both receive the chosen readings. Reset restores 22 °C / 45%.
- **Output behavior:** compiled firmware prints humidity and temperature over
  serial and writes `Temp + humidity` to the HD44780 display through the actual
  Wire/PCF8574 byte stream.
- **Accepted timing:** a complete DHT transaction must satisfy the DHT22 pulse
  and checksum contract; the LCD state changes only after complete I2C writes
  and enable-edge nibbles.
- **Lesson success:** cool/dry, room, and warm/humid control changes produce the
  matching compiled serial values, while the LCD text comes from the same
  firmware run.
- **Failure fixtures:** missing DHT response, invalid checksum, wrong sensor
  pin, wrong I2C address, incomplete LCD nibble, and reset during a transaction.

## 7. NeoPixel glow

- **Parts:** eight WS2812-compatible NeoPixels in GRB, 800 kHz mode.
- **Wiring:** strip DIN to D5, 5 V to 5 V, and GND to the shared ground. The
  starter uses deliberately dim colors; larger or brighter strips require a
  separately rated supply.
- **Program:** fill all pixels with RGB `(24, 160, 120)` for 500 ms, then RGB
  `(255, 80, 64)` for 500 ms, repeatedly.
- **Output behavior:** compiled firmware produces a complete 24-bit GRB word for
  each pixel followed by the protocol reset/latch interval. The visual strip
  changes only after a complete valid frame.
- **Accepted timing:** individual 0/1 pulses and total bit periods must remain
  within the bounded WS2812 timing tolerance used by the exact runtime.
- **Lesson success:** all eight simulated pixels alternate between the two
  colors and reset returns the strip to its unlatched initial state.
- **Failure fixtures:** RGB/GRB channel swap, truncated frame, missing latch,
  out-of-tolerance pulse, noise between frames, and independent-strip crosstalk.

## 8. Tone Timing

- **Parts and wiring:** Piezo buzzer between D8 and GND.
- **Output behavior:** D8 alternates between pitches near 440 Hz and 880 Hz,
  separated by quiet gaps. Reset clears the frequency reading.
- **Failure fixtures:** Opening either buzzer wire leaves the D8 signal active
  and reports the wiring problem at the buzzer.

## 9. Voltage Divider

- **Parts and wiring:** Two 10 kΩ resistors in series between 5 V and GND.
  Their junction connects to A0 configured as INPUT.
- **Input behavior:** The initial reading is 2.5 V and 512 ADC counts. Queue a
  temporary change of the lower resistor to 20 kΩ at +250 ms. The modeled
  junction stays at 2.5 V until that time, then rises to approximately 3.333 V
  and the next sketch sample reads 682 ADC counts.
- **Lesson success:** Quick Preview shows the same readings as the compiled
  firmware. Compiled Test can stop on the first ADC sample of 682 and resume to
  print it. Reset restores the saved values and clears pending changes and
  serial history.
- **Finish wait:** In Quick Preview, a change queued during a Wait updates the
  junction by the end of the Wait. The next Step takes the new ADC sample.
- **Failure fixture:** Opening the ground return removes the modeled junction
  voltage while leaving the generated sketch byte-identical.

## Cross-project invariants

- Reset returns pins, components, serial, timers, lesson checks, and controls to
  one known initial state.
- Unsupported capabilities are labeled `visual-only`, `physical-only`, or
  `unsupported`; they never report simulated success.
- A compile error clears the active firmware identity before another run.
- Save/reopen and share links preserve circuit nets, values, placement, program,
  selected board, and deterministic simulation inputs.
- The selected project board, compile FQBN, upload target, and exporter may not
  silently disagree.
