import { readFileSync } from "node:fs";
import { assemble } from "avr8js/dist/esm/utils/assembler.js";
import { describe, expect, it } from "vitest";
import {
  DhtSensorPeripheral,
  HcSr04Peripheral,
  MAX_FIRMWARE_ADVANCE_MICROSECONDS,
  MAX_PARTIAL_SERIAL_LINE_BYTES,
  MAX_SCHEDULED_INPUTS,
  UnoFirmwareRuntime,
  boardPinForUnoPin,
  unoPinForBoardPin,
  type FirmwareGpioEvent,
  type FirmwarePeripheral,
  type FirmwarePeripheralHost,
  type FirmwareTwiEvent,
  type FirmwareTwiSlave,
} from "../src";

const blinkHex = readFileSync(
  new URL("../fixtures/BlinkUno/BlinkUno.ino.hex", import.meta.url),
  "utf8",
);

function firmwareHex(source: string) {
  const assembled = assemble(source);
  if (assembled.errors.length > 0) throw new Error(assembled.errors.join("\n"));

  const records: string[] = [];
  for (let offset = 0; offset < assembled.bytes.length; offset += 16) {
    const data = [...assembled.bytes.slice(offset, offset + 16)];
    const record = [
      data.length,
      (offset >> 8) & 0xff,
      offset & 0xff,
      0,
      ...data,
    ];
    const checksum = -record.reduce((sum, value) => sum + value, 0) & 0xff;
    records.push(
      `:${[...record, checksum].map((value) => value.toString(16).padStart(2, "0")).join("")}`,
    );
  }
  records.push(":00000001FF");
  return records.join("\n");
}

describe("Uno firmware pin mapping", () => {
  it("maps all standard Uno digital and analog headers to AVR ports", () => {
    expect(unoPinForBoardPin("D0")).toEqual({ port: "D", pin: 0 });
    expect(unoPinForBoardPin(8)).toEqual({ port: "B", pin: 0 });
    expect(unoPinForBoardPin("13")).toEqual({ port: "B", pin: 5 });
    expect(unoPinForBoardPin("A0")).toEqual({ port: "C", pin: 0 });
    expect(unoPinForBoardPin(19)).toEqual({ port: "C", pin: 5 });
    expect(boardPinForUnoPin("B", 6)).toBeUndefined();
    expect(unoPinForBoardPin("D14")).toEqual({ port: "C", pin: 0 });
    expect(() => unoPinForBoardPin("D20")).toThrow("Unsupported");
  });
});

describe("UnoFirmwareRuntime", () => {
  it("retains quiet pin edges when a busy pin fills the shared capture", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex, { capturePinTiming: true });
    runtime.setDigitalInput("D2", true);
    runtime.setDigitalInput("D2", false);
    for (let index = 0; index < 300; index++) {
      runtime.setDigitalInput("D9", index % 2 === 0);
    }
    expect(runtime.snapshot().pinTiming?.truncatedPins).toEqual([]);

    for (let index = 300; index < 4300; index++) {
      runtime.setDigitalInput("D9", index % 2 === 0);
    }
    const { transitions, pinTiming } = runtime.snapshot();
    expect(transitions).toHaveLength(4096);
    expect(transitions.every(({ pin }) => pin === "D9")).toBe(true);
    expect(pinTiming?.truncatedPins).toEqual(["D9"]);
    expect(pinTiming?.transitions.slice(0, 2)).toMatchObject([
      { pin: "D2", value: true, sequence: 0 },
      { pin: "D2", value: false, sequence: 1 },
    ]);
    expect(pinTiming?.transitions.map(({ sequence }) => sequence)).toEqual([
      0, 1, ...Array.from({ length: 4096 }, (_, index) => index + 206),
    ]);

    expect(runtime.drainTransitions()).toEqual(transitions);
    expect(runtime.snapshot().pinTiming).toEqual({ transitions: [], truncatedPins: [] });
    runtime.setDigitalInput("D2", true);
    expect(runtime.snapshot().pinTiming?.transitions).toHaveLength(1);
    runtime.reset();
    expect(runtime.snapshot().pinTiming).toEqual({ transitions: [], truncatedPins: [] });
  });

  it("runs compiled Blink deterministically and reports the actual D13 output", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex);
    const first = runtime.advanceMicroseconds(25_000);
    const firstTransitions = first.transitions.filter(
      (event) => event.pin === "D13",
    );

    expect(firstTransitions.map((event) => event.value)).toEqual([
      true,
      false,
      true,
    ]);
    expect(first.digitalPins.D13).toMatchObject({
      mode: "output",
      value: true,
    });

    runtime.reset();
    const second = runtime.advanceMicroseconds(25_000);
    expect(second.transitions.filter((event) => event.pin === "D13")).toEqual(
      firstTransitions,
    );
  });

  it("applies ordered timestamped digital and analog inputs", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex);
    runtime.scheduleDigitalInput(1_000, "D2", false);
    runtime.scheduleDigitalInput(2_000, "D2", true);
    runtime.scheduleAnalogInput(1_500, "A0", 512.4);

    const snapshot = runtime.advanceMicroseconds(3_000);
    expect(snapshot.digitalPins.D2).toMatchObject({
      mode: "input",
      value: true,
    });
    expect(snapshot.analogInputs.A0).toBe(512);
    expect(snapshot.virtualTimeUs).toBeGreaterThanOrEqual(3_000);
  });

  it("applies an exact voltage at the queued cycle and cancels a queued change on immediate input or reset", () => {
    const runtime = new UnoFirmwareRuntime(firmwareHex("wait: rjmp wait"));
    runtime.setAnalogInputVoltage("A0", 2.5);
    expect(runtime.scheduleAnalogVoltageStep("A0", 10 / 3, 50)).toBe(50_000);
    expect(runtime.advanceMicroseconds(49_999).analogInputs.A0).toBe(512);
    expect(runtime.hasPendingAnalogVoltageStep("A0")).toBe(true);
    expect(runtime.advanceMicroseconds(1).analogInputs.A0).toBe(682);
    expect(runtime.hasPendingAnalogVoltageStep("A0")).toBe(false);

    runtime.scheduleAnalogVoltageStep("A0", 1.25, 50);
    runtime.scheduleAnalogVoltageStep("A0", 3.75, 100);
    expect(runtime.advanceMicroseconds(50_000).analogInputs.A0).toBe(682);
    runtime.setAnalogInputVoltage("A0", 2.5);
    expect(runtime.advanceMicroseconds(100_000).analogInputs.A0).toBe(512);

    runtime.scheduleAnalogVoltageStep("A0", 3.75, 100);
    runtime.reset();
    expect(runtime.hasPendingAnalogVoltageStep("A0")).toBe(false);
    expect(runtime.advanceMicroseconds(100_000).analogInputs.A0).toBeUndefined();
  });

  it("reports the completed ADC conversion even when the input changes during the conversion", () => {
    const runtime = new UnoFirmwareRuntime(firmwareHex(`
      ldi r16, 64
      sts 124, r16
      ldi r16, 199
      sts 122, r16
      wait: rjmp wait
    `));
    runtime.setAnalogInput("A0", 512);
    expect(runtime.advanceMicroseconds(20).adcReadings).toBeUndefined();
    runtime.setAnalogInput("A0", 1023);
    const captured = runtime.advanceMicroseconds(250);
    expect(captured.analogInputs.A0).toBe(1023);
    expect(captured.adcReadings).toEqual([
      { pin: "A0", value: 512, inputVoltage: (512 / 1023) * 5,
        referenceVoltage: 5, completedAtCycle: expect.any(Number), completedAtUs: expect.any(Number) },
    ]);
    expect(captured.adcReadings?.[0]?.completedAtUs).toBeGreaterThan(190);

    expect(runtime.reset().adcReadings).toBeUndefined();
    expect(runtime.advanceMicroseconds(250).adcReadings?.[0]).toMatchObject({
      pin: "A0", value: 0, inputVoltage: undefined, referenceVoltage: 5,
    });
  });

  it("samples a driven analog header at the output level and restores its external input when released", () => {
    const runtime = new UnoFirmwareRuntime(firmwareHex(`
      ldi r16, 1
      out 7, r16
      out 8, r16
      ldi r16, 64
      sts 124, r16
      ldi r16, 199
      sts 122, r16
      wait_high:
      lds r17, 122
      sbrc r17, 6
      rjmp wait_high
      ldi r17, 0
      out 8, r17
      sts 122, r16
      wait_low:
      lds r17, 122
      sbrc r17, 6
      rjmp wait_low
      ldi r17, 0
      out 7, r17
      sts 122, r16
      wait: rjmp wait
    `));
    runtime.setAnalogInputVoltage("A0", 2.5);
    const snapshot = runtime.advanceMicroseconds(600);
    expect(snapshot.adcChanges?.readings.map(({ value, inputVoltage }) => [value, inputVoltage]))
      .toEqual([[1023, 5], [0, 0], [512, 2.5]]);
    expect(snapshot.analogInputs.A0).toBe(512);
  });

  it("retains a bounded history of changed conversions and clears it on reset", () => {
    const runtime = new UnoFirmwareRuntime(firmwareHex(`
      ldi r16, 64
      sts 124, r16
      ldi r16, 199
      sample: sts 122, r16
      wait: lds r17, 122
      sbrc r17, 6
      rjmp wait
      rjmp sample
    `));
    runtime.setAnalogInput("A0", 0);
    const first = runtime.advanceMicroseconds(1_000);
    expect(first.adcChanges).toEqual({ readings: [expect.objectContaining({ value: 0 })], truncated: false });
    expect(first.adcReadings?.[0]?.completedAtCycle).toBeGreaterThan(first.adcChanges!.readings[0]!.completedAtCycle);
    for (let value = 1; value <= 260; value++) {
      runtime.setAnalogInput("A0", value);
      runtime.advanceMicroseconds(300);
    }
    const changes = runtime.snapshot().adcChanges!;
    expect(changes.truncated).toBe(true);
    expect(changes.readings.map(reading => reading.value)).toEqual(Array.from({ length: 256 }, (_, index) => index + 5));
    expect(changes.readings.every((reading, index, readings) =>
      !index || reading.completedAtCycle > readings[index - 1]!.completedAtCycle)).toBe(true);
    expect(runtime.reset().adcChanges).toBeUndefined();
  });

  it("breaks on a future matching ADC conversion without advancing to the requested endpoint", () => {
    const runtime = new UnoFirmwareRuntime(firmwareHex(`
      ldi r16, 64
      sts 124, r16
      ldi r16, 199
      sample: sts 122, r16
      wait: lds r17, 122
      sbrc r17, 6
      rjmp wait
      rjmp sample
    `));
    runtime.setAnalogInput("A0", 512);
    runtime.armAdcReading("A0", 1023);
    runtime.scheduleAnalogStep("A0", 1023, 1);
    const stopped = runtime.advanceMicroseconds(5_000);
    const match = runtime.matchedAdcReading!;
    expect(match).toMatchObject({ pin: "A0", value: 1023, inputVoltage: 5 });
    expect(stopped.cycles).toBe(match.completedAtCycle);
    expect(stopped.virtualTimeUs).toBeGreaterThan(1_000);
    expect(stopped.virtualTimeUs).toBeLessThan(1_200);
    expect(stopped.adcReadings).toEqual([match]);
    expect(runtime.advanceMicroseconds(50).cycles).toBe(stopped.cycles);
    runtime.clearAdcReading();
    runtime.armAdcReading("A0", 1023);
    expect(runtime.matchedAdcReading).toBeUndefined();
    const next = runtime.advanceMicroseconds(200);
    expect(next.cycles).toBeGreaterThan(stopped.cycles);
    expect(next.cycles).toBe(runtime.matchedAdcReading?.completedAtCycle);
    expect(next.adcChanges?.readings).toHaveLength(2);
    expect(runtime.reset().adcReadings).toBeUndefined();
    expect(runtime.matchedAdcReading).toBeUndefined();
  });

  it("captures changed input levels without counting writes to firmware-driven outputs", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex);
    runtime.advanceMicroseconds(1_000);
    runtime.setDigitalInput("A0", true);
    runtime.scheduleDigitalInput(1_500, "A0", true);
    runtime.scheduleDigitalInput(2_000, "A0", false);
    const before = runtime.snapshot().transitions;
    runtime.setDigitalInput("D13", false);
    expect(runtime.snapshot().transitions).toEqual(before);

    const captured = runtime.advanceMicroseconds(2_000);
    const a0 = captured.transitions.filter((event) => event.pin === "A0");
    expect(a0.map((event) => event.value)).toEqual([true, false]);
    expect(a0[0]!.microseconds).toBeGreaterThanOrEqual(1_000);
    expect(a0[1]!.microseconds).toBeGreaterThanOrEqual(2_000);
    expect(a0[1]!.microseconds).toBeLessThan(2_001);
    expect(runtime.reset().transitions).toEqual([]);
  });

  it("bounds work per advance and rejects invalid inputs", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex);

    expect(() =>
      runtime.advanceMicroseconds(MAX_FIRMWARE_ADVANCE_MICROSECONDS + 1),
    ).toThrow("durationUs");
    expect(() => runtime.setAnalogInput("A0", Number.NaN)).toThrow("finite");
    expect(() => runtime.scheduleSerialByte(0, 256)).toThrow("one byte");
  });

  it("rejects scheduled inputs beyond the bounded queue and preserves accepted ordering", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex);

    for (let index = 0; index < MAX_SCHEDULED_INPUTS; index += 1) {
      runtime.scheduleDigitalInput(1_000, "D2", index % 2 === 0);
    }

    expect(() => runtime.scheduleDigitalInput(1_000, "D2", false)).toThrow(
      `Scheduled input queue is limited to ${MAX_SCHEDULED_INPUTS} entries`,
    );

    const snapshot = runtime.advanceMicroseconds(1_000);
    expect(snapshot.digitalPins.D2).toMatchObject({ mode: "input", value: false });
    expect(() => runtime.scheduleDigitalInput(2_000, "D2", true)).not.toThrow();
  });

  it("tracks I²C retention independently and clears the capture on reset", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex);
    const capture = (runtime as unknown as { captureTwiEvent(event: FirmwareTwiEvent): void }).captureTwiEvent.bind(runtime);
    for (let cycle = 0; cycle < 4_099; cycle += 1) {
      capture({ type: "start", cycle, microseconds: cycle / 16, repeated: false });
    }
    const snapshot = runtime.snapshot();
    expect(snapshot.twiEvents).toHaveLength(4_096);
    expect(snapshot.twiEvents[0]?.cycle).toBe(3);
    expect(snapshot.droppedTwiEvents).toBe(3);
    expect(runtime.drainTwiEvents()).toEqual(snapshot.twiEvents);
    expect(runtime.snapshot().droppedTwiEvents).toBeUndefined();
    capture({ type: "stop", cycle: 4_099, microseconds: 4_099 / 16 });
    expect(runtime.reset().twiEvents).toEqual([]);
    expect(runtime.snapshot().droppedTwiEvents).toBeUndefined();
  });

  it("bounds an unterminated serial line and reports every discarded byte", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex);
    const captureSerialByte = (
      runtime as unknown as { captureSerialByte(value: number): void }
    ).captureSerialByte.bind(runtime);
    const overflowBytes = 257;

    for (let index = 0; index < MAX_PARTIAL_SERIAL_LINE_BYTES + overflowBytes; index += 1) {
      captureSerialByte("A".charCodeAt(0));
    }

    const bounded = runtime.snapshot();
    expect(bounded.partialSerialLine).toBe("A".repeat(MAX_PARTIAL_SERIAL_LINE_BYTES));
    expect(bounded.droppedEvents).toBe(overflowBytes);

    captureSerialByte("\n".charCodeAt(0));
    const completed = runtime.snapshot();
    expect(completed.partialSerialLine).toBe("");
    expect(completed.serialLog.at(-1)?.text).toBe("A".repeat(MAX_PARTIAL_SERIAL_LINE_BYTES));
    expect(completed.droppedEvents).toBe(overflowBytes);

    for (const byte of ["B", "\r", "\n"]) captureSerialByte(byte.charCodeAt(0));
    const nextLine = runtime.snapshot();
    expect(nextLine.serialLog.at(-1)?.text).toBe("B");
    expect(nextLine.partialSerialLine).toBe("");
    expect(nextLine.droppedEvents).toBe(overflowBytes);
  });

  it("paces incoming serial in virtual time, rejects overlap, and clears queued bytes on reset", () => {
    const runtime = new UnoFirmwareRuntime(firmwareHex(`
      ldi r16, 103
      sts 196, r16
      ldi r16, 24
      sts 193, r16
      poll: lds r16, 192
      sbrs r16, 7
      rjmp poll
      lds r17, 198
      sts 198, r17
      rjmp poll
    `));
    expect(runtime.snapshot().serialReceiver).toEqual({ enabled: false });
    expect(() => runtime.queueSerialText("ping\n")).toThrow("Serial.begin()");
    expect(runtime.advanceMicroseconds(10).serialReceiver).toEqual({ enabled: true });
    expect(() => runtime.queueSerialText("café")).toThrow("ASCII");
    runtime.queueSerialText("ping\r\n");
    expect(runtime.snapshot().serialReceiver?.message).toEqual({ totalBytes: 6, receivedBytes: 0, pending: true });
    expect(() => runtime.queueSerialText("another")).toThrow("still queued");
    expect(runtime.advanceMicroseconds(1_000).partialSerialLine).toBe("");
    const reply = runtime.advanceMicroseconds(7_000);
    expect(reply.serialReceiver?.message).toEqual({ totalBytes: 6, receivedBytes: 6, pending: false });
    expect(reply.serialLog.map(({ text }) => text)).toEqual(["ping"]);
    expect(reply.serialLog[0]!.microseconds).toBeGreaterThan(6_000);

    runtime.queueSerialText("stale\n");
    expect(runtime.reset().serialReceiver).toEqual({ enabled: false });
    expect(runtime.advanceMicroseconds(10_000).serialLog).toEqual([]);
    runtime.queueSerialText("fresh\n");
    expect(runtime.advanceMicroseconds(10_000).serialLog.map(({ text }) => text)).toEqual(["fresh"]);
  });

  it("reports an interrupted transfer without counting a discarded frame as received", () => {
    const runtime = new UnoFirmwareRuntime(firmwareHex(`
      ldi r16, 103
      sts 196, r16
      ldi r16, 24
      sts 193, r16
      ldi r18, 100
      count: dec r18
      brne count
      ldi r16, 0
      sts 193, r16
      wait: rjmp wait
    `));
    runtime.advanceMicroseconds(5);
    runtime.queueSerialText("ping");
    expect(runtime.advanceMicroseconds(50).serialReceiver).toEqual({
      enabled: false, message: { totalBytes: 4, receivedBytes: 0, pending: true },
    });
    expect(runtime.advanceMicroseconds(2_000).serialReceiver).toEqual({
      enabled: false, message: { totalBytes: 4, receivedBytes: 0, pending: false },
    });
  });

  it("stops on the next completed case-sensitive serial match, leaving later output unexecuted", () => {
    const write = (text: string) => Array.from(text, (character) =>
      `ldi r16, ${character.charCodeAt(0)}\nsts 198, r16`).join("\n");
    const runtime = new UnoFirmwareRuntime(firmwareHex(`
      ldi r16, 8
      sts 193, r16
      ${write("ok\n")}
      ${write("found OK\r\n")}
      ${write("OK again\n")}
      wait: rjmp wait
    `));
    expect(() => runtime.armSerialLine(" ")).toThrow("1–80");
    expect(() => runtime.armSerialLine("a\nb")).toThrow("one line");
    runtime.armSerialLine("OK");
    const stopped = runtime.advanceMicroseconds(1_000);
    const matched = runtime.matchedSerialLine!;
    expect(stopped.serialLog.map(({ text }) => text)).toEqual(["ok", "found OK"]);
    expect(matched).toEqual(stopped.serialLog.at(-1));
    expect(stopped.cycles - matched.cycle).toBeLessThanOrEqual(2);
    expect(runtime.advanceMicroseconds(100)).toEqual(stopped);

    runtime.armSerialLine("OK");
    expect(runtime.matchedSerialLine).toBeUndefined();
    expect(runtime.advanceMicroseconds(100).serialLog.at(-1)?.text).toBe("OK again");
    expect(runtime.matchedSerialLine?.text).toBe("OK again");
    expect(runtime.reset().serialLog).toEqual([]);
    expect(runtime.matchedSerialLine).toBeUndefined();
  });

  it("lets a peripheral react to firmware pin direction and drive an input edge in the same advance", () => {
    const events: Array<{ previousMode: string; mode: string }> = [];
    const responder: FirmwarePeripheral = {
      connect(host) {
        host.setDigitalInput("D2", true);
        return host.onGpioChange((event) => {
          if (event.pin !== "D2") return;
          events.push({
            previousMode: event.previous.mode,
            mode: event.current.mode,
          });
          if (
            event.previous.mode === "output" &&
            event.current.mode !== "output"
          ) {
            host.scheduleDigitalInputAfterMicroseconds(8, "D2", false);
          }
        });
      },
    };
    const firmware = firmwareHex(`
      sbi 10, 2
      cbi 11, 2
      nop
      cbi 10, 2
      sbi 11, 2
    wait_for_device:
      in r16, 9
      sbrc r16, 2
      rjmp wait_for_device
      sbi 4, 5
      sbi 5, 5
    done:
      rjmp done
    `);

    const runtime = new UnoFirmwareRuntime(firmware, {
      peripherals: [responder],
    });
    const snapshot = runtime.advanceMicroseconds(100);

    expect(events).toContainEqual({ previousMode: "output", mode: "input" });
    expect(snapshot.digitalPins.D2).toEqual({
      mode: "input-pullup",
      value: false,
    });
    expect(snapshot.digitalPins.D13).toEqual({ mode: "output", value: true });
  });

  it("responds to a compiled DHT22 start pulse with the configured humidity data", () => {
    const firmware = firmwareHex(`
      sbi 10, 2
      cbi 11, 2
      ldi r18, 255
    start_delay_outer:
      ldi r19, 36
    start_delay_inner:
      dec r19
      brne start_delay_inner
      dec r18
      brne start_delay_outer
      cbi 10, 2
      sbi 11, 2
    wait_response_low:
      in r16, 9
      sbrc r16, 2
      rjmp wait_response_low
    wait_response_high:
      in r16, 9
      sbrs r16, 2
      rjmp wait_response_high
    wait_first_data_low:
      in r16, 9
      sbrc r16, 2
      rjmp wait_first_data_low
      ldi r22, 16
      clr r21
    read_humidity_bit:
    wait_bit_high:
      in r16, 9
      sbrs r16, 2
      rjmp wait_bit_high
      clr r20
    count_bit_high:
      inc r20
      in r16, 9
      sbrc r16, 2
      rjmp count_bit_high
      lsl r21
      cpi r20, 140
      brlo humidity_zero
      ori r21, 1
    humidity_zero:
      dec r22
      brne read_humidity_bit
      cpi r21, 0x37
      brne failed
      sbi 4, 5
      sbi 5, 5
    passed:
      rjmp passed
    failed:
      sbi 4, 5
      cbi 5, 5
      rjmp failed
    `);
    const dht = new DhtSensorPeripheral({
      pin: "D2",
      type: "DHT22",
      humidity: 56.7,
      temperatureC: 23.4,
    });

    const runtime = new UnoFirmwareRuntime(firmware, { peripherals: [dht] });
    expect(dht.getResponseFrame()).toBeUndefined();
    const snapshot = runtime.advanceMicroseconds(10_000);

    expect(snapshot.digitalPins.D13).toEqual({ mode: "output", value: true });
    expect(dht.getResponseFrame()).toMatchObject({
      pin: "D2", type: "DHT22", bytes: [0x02, 0x37, 0, 0xea, 0x23], complete: true, checksumValid: true,
    });
    const frame = dht.getResponseFrame()!;
    expect(frame.requestLowUs).toBeGreaterThanOrEqual(1_000);
    expect(frame.completedAtUs).toBeLessThan(10_000);
    dht.setReading(20, -5);
    expect(dht.getResponseFrame()).toEqual(frame);
    dht.setNextChecksumCorrupted(true);
    runtime.reset();
    expect(dht.getResponseFrame()).toBeUndefined();
    expect(dht.nextChecksumCorrupted).toBe(false);
    dht.setNextChecksumCorrupted(true);
    runtime.advanceMicroseconds(10_000);
    expect(dht.getResponseFrame()).toMatchObject({
      bytes: [0x00, 0xc8, 0x80, 0x32, 0x7b], complete: true, checksumValid: false,
    });
    expect(dht.nextChecksumCorrupted).toBe(false);
  });

  it("bridges AVR TWI address and byte states to an ACKing read/write slave", () => {
    const calls: string[] = [];
    const slave: FirmwareTwiSlave = {
      address: 0x27,
      onAddress(event) {
        calls.push(`address:${event.direction}`);
        return true;
      },
      writeByte(value) {
        calls.push(`write:${value}`);
        return true;
      },
      readByte() {
        calls.push("read");
        return 0x5a;
      },
      onStop() {
        calls.push("stop");
      },
    };
    const peripheral: FirmwarePeripheral = {
      connect(host) {
        return host.registerTwiSlave(slave);
      },
    };
    const firmware = firmwareHex(`
      ldi r16, 0xa4
      sts 188, r16
    wait_start_write:
      lds r16, 188
      sbrs r16, 7
      rjmp wait_start_write
      ldi r16, 0x4e
      sts 187, r16
      ldi r16, 0x84
      sts 188, r16
    wait_address_write:
      lds r16, 188
      sbrs r16, 7
      rjmp wait_address_write
      ldi r16, 0xa5
      sts 187, r16
      ldi r16, 0x84
      sts 188, r16
    wait_data_write:
      lds r16, 188
      sbrs r16, 7
      rjmp wait_data_write
      ldi r16, 0xa4
      sts 188, r16
    wait_repeated_start:
      lds r16, 188
      sbrs r16, 7
      rjmp wait_repeated_start
      ldi r16, 0x4f
      sts 187, r16
      ldi r16, 0x84
      sts 188, r16
    wait_address_read:
      lds r16, 188
      sbrs r16, 7
      rjmp wait_address_read
      ldi r16, 0x84
      sts 188, r16
    wait_data_read:
      lds r16, 188
      sbrs r16, 7
      rjmp wait_data_read
      lds r17, 187
      cpi r17, 0x5a
      brne twi_failed
      ldi r16, 0x94
      sts 188, r16
      sbi 4, 5
      sbi 5, 5
    twi_passed:
      rjmp twi_passed
    twi_failed:
      sbi 4, 5
      cbi 5, 5
      rjmp twi_failed
    `);

    const runtime = new UnoFirmwareRuntime(firmware, {
      peripherals: [peripheral],
    });
    const snapshot = runtime.advanceMicroseconds(1_000);

    expect(calls).toEqual([
      "address:write",
      "write:165",
      "address:read",
      "read",
      "stop",
    ]);
    expect(snapshot.twiEvents.map((event) => event.type)).toEqual([
      "start",
      "address",
      "write",
      "start",
      "address",
      "read",
      "stop",
    ]);
    expect(
      snapshot.twiEvents.find(
        (event) => event.type === "address" && event.direction === "write",
      ),
    ).toMatchObject({
      address: 0x27,
      acknowledged: true,
    });
    expect(
      snapshot.twiEvents.find((event) => event.type === "read"),
    ).toMatchObject({
      value: 0x5a,
      masterAcknowledged: false,
    });
    expect(snapshot.digitalPins.D13).toEqual({ mode: "output", value: true });
  });
});

describe("HcSr04Peripheral", () => {
  function fixture() {
    const listeners = new Set<(event: FirmwareGpioEvent) => void>();
    const scheduled: Array<{ cycle: number; pin: string; value: boolean }> = [];
    const driven: Array<{ pin: string; value: boolean }> = [];
    let cycles = 0;
    const host: FirmwarePeripheralHost = {
      clockHz: 16_000_000,
      get cycles() {
        return cycles;
      },
      get virtualTimeUs() {
        return cycles / 16;
      },
      getDigitalPinState: () => ({ mode: "input", value: false }),
      setDigitalInput: (pin, value) => driven.push({ pin: String(pin), value }),
      scheduleDigitalInputAtCycle: (cycle, pin, value) =>
        scheduled.push({ cycle, pin: String(pin), value }),
      scheduleDigitalInputAfterMicroseconds: () => undefined,
      onGpioChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      registerTwiSlave: () => () => undefined,
    };
    const emit = (
      pin: "D5" | "D6",
      cycle: number,
      previousValue: boolean,
      value: boolean,
    ) => {
      cycles = cycle;
      const event: FirmwareGpioEvent = {
        pin,
        cycle,
        microseconds: cycle / 16,
        previous: { mode: "output", value: previousValue },
        current: { mode: "output", value },
      };
      for (const listener of listeners) listener(event);
    };
    const trigger = (startCycle: number, widthUs: number, pin: "D5" | "D6" = "D6") => {
      emit(pin, startCycle, false, true);
      emit(pin, startCycle + widthUs * 16, true, false);
    };
    return { driven, host, scheduled, trigger, advanceTo: (cycle: number) => { cycles = cycle; } };
  }

  it("drives one cycle-timed echo per valid trigger and uses updated distances", () => {
    const { driven, host, scheduled, trigger, advanceTo } = fixture();
    const sensor = new HcSr04Peripheral({
      triggerPin: "D6",
      echoPin: "D7",
      distanceCm: 20,
    });
    sensor.connect(host);

    expect(driven).toEqual([{ pin: "D7", value: false }]);
    expect(sensor.getMeasurement()).toBeUndefined();
    trigger(1_000, 10);
    const first = [...scheduled];
    expect(first.map((event) => event.value)).toEqual([true, false]);
    expect((first[1]!.cycle - first[0]!.cycle) / 16).toBe(20 * 58);
    expect(sensor.getMeasurement()).toMatchObject({
      triggerPin: "D6", echoPin: "D7", status: "pending", triggerWidthUs: 10,
      triggerCompletedAtUs: 72.5, targetDistanceCm: 20, echoWidthUs: 1160,
    });
    sensor.setDistanceCm(200);
    advanceTo(first[1]!.cycle);
    expect(sensor.getMeasurement()).toMatchObject({ status: "complete", targetDistanceCm: 20, echoWidthUs: 1160 });

    scheduled.length = 0;
    trigger(50_000, 12);
    expect(scheduled.map((event) => event.value)).toEqual([true, false]);
    expect((scheduled[1]!.cycle - scheduled[0]!.cycle) / 16).toBe(200 * 58);
    expect(sensor.getMeasurement()).toMatchObject({ status: "pending", targetDistanceCm: 200, echoWidthUs: 11600 });
    sensor.setEchoEnabled(false);
    trigger(300_000, 10);
    expect(sensor.getMeasurement()).toMatchObject({ status: "suppressed", triggerWidthUs: 10 });
    expect(sensor.getMeasurement()).not.toHaveProperty("echoWidthUs");
    expect(scheduled).toHaveLength(2);
  });

  it("does not invent echoes for the wrong pin or an invalid trigger and rejects out-of-range distances", () => {
    const { host, scheduled, trigger } = fixture();
    const sensor = new HcSr04Peripheral({
      triggerPin: "D6",
      echoPin: "D7",
      distanceCm: 42,
    });
    sensor.connect(host);

    trigger(1_000, 20, "D5");
    expect(sensor.getMeasurement()).toBeUndefined();
    trigger(2_000, 9);
    expect(scheduled).toEqual([]);
    expect(sensor.getMeasurement()).toMatchObject({ status: "short-trigger", triggerWidthUs: 9 });
    expect(() => sensor.setDistanceCm(1)).toThrow("between 2 and 400");
    expect(() => sensor.setDistanceCm(401)).toThrow("between 2 and 400");
    expect(() => sensor.setDistanceCm(Number.NaN)).toThrow("between 2 and 400");
    expect(scheduled).toEqual([]);
  });

  it("skips only the next usable echo without disturbing one already scheduled", () => {
    const { host, scheduled, trigger } = fixture();
    const sensor = new HcSr04Peripheral({ triggerPin: "D6", echoPin: "D7", distanceCm: 20 });
    sensor.connect(host);
    trigger(1_000, 10);
    sensor.setNextEchoSkipped(true);
    trigger(10_000, 12);
    expect(scheduled).toHaveLength(2);
    expect(sensor.nextEchoSkipped).toBe(true);
    trigger(30_000, 9);
    expect(sensor.getMeasurement()?.status).toBe("short-trigger");
    expect(sensor.nextEchoSkipped).toBe(true);
    trigger(40_000, 10);
    expect(sensor.getMeasurement()?.status).toBe("skipped");
    expect(sensor.nextEchoSkipped).toBe(false);
    expect(scheduled).toHaveLength(2);
    trigger(50_000, 10);
    expect(sensor.getMeasurement()).toMatchObject({ status: "pending", targetDistanceCm: 20, echoWidthUs: 1160 });
    expect(scheduled).toHaveLength(4);
    sensor.setNextEchoSkipped(true);
    sensor.reset(host);
    expect(sensor.nextEchoSkipped).toBe(false);
  });

  it("resets pending pulse state deterministically", () => {
    const { driven, host, scheduled, trigger } = fixture();
    const sensor = new HcSr04Peripheral({
      triggerPin: "D6",
      echoPin: "D7",
      distanceCm: 42,
    });
    sensor.connect(host);
    trigger(1_000, 10);
    const firstOffsets = scheduled.map((event) => event.cycle - (1_000 + 160));

    scheduled.length = 0;
    sensor.reset(host);
    expect(sensor.getMeasurement()).toBeUndefined();
    trigger(20_000, 10);
    expect(scheduled.map((event) => event.cycle - (20_000 + 160))).toEqual(firstOffsets);
    expect(driven.at(-1)).toEqual({ pin: "D7", value: false });
  });
});
