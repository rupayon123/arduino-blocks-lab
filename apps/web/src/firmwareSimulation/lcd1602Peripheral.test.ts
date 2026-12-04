import { describe, expect, it } from "vitest";
import type {
  FirmwareGpioEvent,
  FirmwarePeripheralHost,
  FirmwareTwiSlave,
} from "@abl/avr-simulator";
import { Pcf8574Lcd1602Peripheral } from "./lcd1602Peripheral";

function fakeHost() {
  const slaves = new Map<number, FirmwareTwiSlave>();
  const host: FirmwarePeripheralHost = {
    clockHz: 16_000_000,
    cycles: 0,
    virtualTimeUs: 0,
    getDigitalPinState: () => ({ mode: "input", value: false }),
    setDigitalInput: () => undefined,
    scheduleDigitalInputAtCycle: () => undefined,
    scheduleDigitalInputAfterMicroseconds: () => undefined,
    onGpioChange: (_listener: (event: FirmwareGpioEvent) => void) => () => undefined,
    registerTwiSlave: (candidate) => {
      if (slaves.has(candidate.address)) throw new Error("Address is already registered");
      slaves.set(candidate.address, candidate);
      return () => {
        if (slaves.get(candidate.address) === candidate) slaves.delete(candidate.address);
      };
    },
  };
  return { host, slave: () => slaves.values().next().value, slaves };
}

const ENABLE = 0x04;
const BACKLIGHT = 0x08;

function pulse(slave: FirmwareTwiSlave, nibble: number, rs = false) {
  const value = ((nibble & 0x0f) << 4) | BACKLIGHT | (rs ? 0x01 : 0);
  slave.writeByte?.(value | ENABLE, {
    type: "write",
    address: slave.address,
    value: value | ENABLE,
    cycle: 0,
    microseconds: 0,
  });
  slave.writeByte?.(value, {
    type: "write",
    address: slave.address,
    value,
    cycle: 0,
    microseconds: 0,
  });
}

function initializeFourBit(slave: FirmwareTwiSlave) {
  pulse(slave, 0x03);
  pulse(slave, 0x03);
  pulse(slave, 0x03);
  pulse(slave, 0x02);
}

function byte(slave: FirmwareTwiSlave, value: number, rs = false) {
  pulse(slave, value >> 4, rs);
  pulse(slave, value & 0x0f, rs);
}

describe("PCF8574-backed LCD1602 peripheral", () => {
  it("decodes the actual LiquidCrystal_I2C enable-edge nibble stream into two display rows", () => {
    const fixture = fakeHost();
    const lcd = new Pcf8574Lcd1602Peripheral({ address: 0x27, columns: 16, rows: 2 });
    lcd.connect(fixture.host);
    const slave = fixture.slave();
    expect(slave?.address).toBe(0x27);

    initializeFourBit(slave!);
    byte(slave!, 0x01);
    byte(slave!, 0x80);
    for (const character of "Temp + humidity") byte(slave!, character.charCodeAt(0), true);
    byte(slave!, 0xc0);
    for (const character of "22C 45%") byte(slave!, character.charCodeAt(0), true);

    expect(lcd.snapshot()).toEqual({
      text: "Temp + humidity\n22C 45%",
      lines: ["Temp + humidity", "22C 45%"],
      backlight: true,
      initialized: true,
      displayChanged: true,
    });
  });

  it("does not invent characters from incomplete nibbles and resets all decoder state", () => {
    const fixture = fakeHost();
    const lcd = new Pcf8574Lcd1602Peripheral({ address: 0x3f, columns: 16, rows: 2 });
    lcd.connect(fixture.host);
    const slave = fixture.slave()!;

    initializeFourBit(slave);
    pulse(slave, 0x04, true);
    expect(lcd.snapshot().text).toBe("");

    lcd.reset();
    expect(lcd.snapshot()).toMatchObject({
      text: "",
      lines: ["", ""],
      initialized: false,
      displayChanged: false,
    });
  });

  it("bounds geometry and rejects invalid I2C addresses", () => {
    expect(() => new Pcf8574Lcd1602Peripheral({ address: 0x80, columns: 16, rows: 2 })).toThrow(
      "7-bit",
    );
    expect(() => new Pcf8574Lcd1602Peripheral({ address: 0x27, columns: 0, rows: 2 })).toThrow(
      "columns",
    );
    expect(() => new Pcf8574Lcd1602Peripheral({ address: 0x27, columns: 16, rows: 5 })).toThrow(
      "rows",
    );
  });

  it("moves the LCD registration without dropping the original address on a collision", () => {
    const { host, slaves } = fakeHost();
    const lcd = new Pcf8574Lcd1602Peripheral({ address: 0x27, columns: 16, rows: 2 });
    const detach = lcd.connect(host);
    const releaseOther = host.registerTwiSlave({ address: 0x3f });
    expect(() => lcd.setAddress(0x3f)).toThrow("Address is already registered");
    expect(lcd.address).toBe(0x27);
    expect(slaves.has(0x27)).toBe(true);
    releaseOther();
    lcd.setAddress(0x3f);
    expect(lcd.address).toBe(0x3f);
    expect([...slaves.keys()]).toEqual([0x3f]);
    detach();
    expect(slaves.size).toBe(0);
  });
});
