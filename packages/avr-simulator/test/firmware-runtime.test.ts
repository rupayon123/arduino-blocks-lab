import { readFileSync } from "node:fs";
import { assemble } from "avr8js/dist/esm/utils/assembler.js";
import { describe, expect, it } from "vitest";
import {
  DhtSensorPeripheral,
  HcSr04Peripheral,
  MAX_FIRMWARE_ADVANCE_MICROSECONDS,
  UnoFirmwareRuntime,
  boardPinForUnoPin,
  unoPinForBoardPin,
  type FirmwareGpioEvent,
  type FirmwarePeripheral,
  type FirmwarePeripheralHost,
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

  it("bounds work per advance and rejects invalid inputs", () => {
    const runtime = new UnoFirmwareRuntime(blinkHex);

    expect(() =>
      runtime.advanceMicroseconds(MAX_FIRMWARE_ADVANCE_MICROSECONDS + 1),
    ).toThrow("durationUs");
    expect(() => runtime.setAnalogInput("A0", Number.NaN)).toThrow("finite");
    expect(() => runtime.scheduleSerialByte(0, 256)).toThrow("one byte");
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
    const snapshot = runtime.advanceMicroseconds(10_000);

    expect(snapshot.digitalPins.D13).toEqual({ mode: "output", value: true });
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
    return { driven, host, scheduled, trigger };
  }

  it("drives one cycle-timed echo per valid trigger and uses updated distances", () => {
    const { driven, host, scheduled, trigger } = fixture();
    const sensor = new HcSr04Peripheral({
      triggerPin: "D6",
      echoPin: "D7",
      distanceCm: 20,
    });
    sensor.connect(host);

    expect(driven).toEqual([{ pin: "D7", value: false }]);
    trigger(1_000, 10);
    const first = [...scheduled];
    expect(first.map((event) => event.value)).toEqual([true, false]);
    expect((first[1]!.cycle - first[0]!.cycle) / 16).toBe(20 * 58);

    scheduled.length = 0;
    sensor.setDistanceCm(200);
    trigger(50_000, 12);
    expect(scheduled.map((event) => event.value)).toEqual([true, false]);
    expect((scheduled[1]!.cycle - scheduled[0]!.cycle) / 16).toBe(200 * 58);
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
    trigger(2_000, 9);
    expect(scheduled).toEqual([]);
    expect(() => sensor.setDistanceCm(1)).toThrow("between 2 and 400");
    expect(() => sensor.setDistanceCm(401)).toThrow("between 2 and 400");
    expect(() => sensor.setDistanceCm(Number.NaN)).toThrow("between 2 and 400");
    expect(scheduled).toEqual([]);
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
    trigger(20_000, 10);
    expect(scheduled.map((event) => event.cycle - (20_000 + 160))).toEqual(firstOffsets);
    expect(driven.at(-1)).toEqual({ pin: "D7", value: false });
  });
});
