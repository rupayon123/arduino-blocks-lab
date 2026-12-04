import type { ProjectDocument } from "@abl/block-schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { starterProjects } from "@abl/catalog";
import { deleteCircuitWire } from "../circuitDocument";
import { COMPILER_CONTRACT_VERSION, type FirmwareArtifact } from "../compilerAdapter";
import type { PreparedFirmwareSimulationSessionConfig } from "./protocol";
import { CompiledUnoFirmwareRuntime } from "./runtime";

type FixtureLcdSlave = {
  address: number;
  writeByte?: (
    value: number,
    event: { type: "write"; value: number; cycle: number; microseconds: number; address?: number },
  ) => boolean | void;
};

type FixturePeripheral = {
  connect(host: unknown): void | (() => void);
  reset?(host: unknown): void;
};

const fixtureState = vi.hoisted(() => ({
  dhtOptions: [] as Array<{ pin: string | number; type: string; humidity: number; temperatureC: number }>,
  dhtReadings: [] as Array<{ humidity: number; temperatureC: number }>,
  peripheralCount: 0,
}));

vi.mock("@abl/avr-simulator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@abl/avr-simulator")>();

  class DhtFixturePeripheral {
    nextChecksumCorrupted = false;
    constructor(options: { pin: string | number; type: string; humidity: number; temperatureC: number }) {
      fixtureState.dhtOptions.push(options);
    }
    connect() {}
    reset() { this.nextChecksumCorrupted = false; }
    getResponseFrame() { return undefined; }
    setNextChecksumCorrupted(queued: boolean) { this.nextChecksumCorrupted = queued; }
    setReading(humidity: number, temperatureC: number) {
      fixtureState.dhtReadings.push({ humidity, temperatureC });
    }
  }

  class WeatherFixtureFirmwareRuntime {
    private timeUs = 0;
    private wroteDisplay = false;
    private readonly peripherals: FixturePeripheral[];
    private lcdSlave: FixtureLcdSlave | undefined;
    private readonly host = {
      clockHz: 16_000_000,
      cycles: 0,
      virtualTimeUs: 0,
      getDigitalPinState: () => ({ mode: "input" as const, value: true }),
      setDigitalInput: () => undefined,
      scheduleDigitalInputAtCycle: () => undefined,
      scheduleDigitalInputAfterMicroseconds: () => undefined,
      onGpioChange: () => () => undefined,
      registerTwiSlave: (slave: FixtureLcdSlave) => {
        this.lcdSlave = slave;
        return () => {
          if (this.lcdSlave === slave) this.lcdSlave = undefined;
        };
      },
    };

    constructor(_intelHex: string, options: { peripherals?: FixturePeripheral[] } = {}) {
      this.peripherals = [...(options.peripherals ?? [])];
      fixtureState.peripheralCount = this.peripherals.length;
      for (const peripheral of this.peripherals) peripheral.connect(this.host);
    }

    reset() {
      this.timeUs = 0;
      this.wroteDisplay = false;
      for (const peripheral of this.peripherals) peripheral.reset?.(this.host);
      return this.snapshot();
    }

    advanceMicroseconds(durationUs: number) {
      this.timeUs += durationUs;
      if (!this.wroteDisplay && this.timeUs > 0 && this.lcdSlave) {
        this.wroteDisplay = true;
        writeDisplay(this.lcdSlave, "Temp + humidity");
      }
      return this.snapshot();
    }

    setDigitalInput() {}
    setAnalogInput() {}
    scheduleDigitalInput() {}
    scheduleAnalogInput() {}

    snapshot() {
      return {
        cycles: this.timeUs * 16,
        virtualTimeUs: this.timeUs,
        digitalPins: {
          D4: { mode: "input-pullup" as const, value: true },
          A4: { mode: "input-pullup" as const, value: true },
          A5: { mode: "input-pullup" as const, value: true },
        },
        analogInputs: {},
        serialLog: [],
        transitions: [],
        twiEvents: [],
        partialSerialLine: "",
        droppedEvents: 0,
      };
    }
  }

  return {
    ...actual,
    DhtSensorPeripheral: DhtFixturePeripheral,
    UnoFirmwareRuntime: WeatherFixtureFirmwareRuntime,
  };
});

const ENABLE = 0x04;
const BACKLIGHT = 0x08;

function writeDisplay(
  slave: FixtureLcdSlave,
  text: string,
) {
  const write = (value: number) =>
    slave.writeByte?.(value, { type: "write", address: slave.address, value, cycle: 0, microseconds: 0 });
  const pulse = (nibble: number, data = false) => {
    const base = ((nibble & 0x0f) << 4) | BACKLIGHT | (data ? 0x01 : 0);
    write(base | ENABLE);
    write(base);
  };
  const byte = (value: number, data = false) => {
    pulse(value >> 4, data);
    pulse(value & 0x0f, data);
  };
  pulse(0x03);
  pulse(0x03);
  pulse(0x03);
  pulse(0x02);
  byte(0x01);
  byte(0x80);
  for (const character of text) byte(character.charCodeAt(0), true);
}

function weatherSession(): PreparedFirmwareSimulationSessionConfig {
  const project: ProjectDocument = {
    schemaVersion: "2.0.0",
    name: "Weather LCD",
    boardId: "arduino-uno",
    components: [
      {
        id: "weather-sensor",
        componentId: "dht22",
        label: "Weather Sensor",
        pins: { signal: 4, type: "DHT22", power: "5V", ground: "GND" },
        values: { temperatureC: 22, humidity: 45 },
      },
      {
        id: "weather-display",
        componentId: "lcd-1602-i2c",
        label: "Weather Display",
        pins: { address: "0x27", columns: 16, rows: 2, sda: "A4", scl: "A5" },
      },
    ],
    program: [],
    connections: [
      { id: "dht", componentId: "weather-sensor", pin: "signal", boardPin: "4" },
      { id: "sda", componentId: "weather-display", pin: "sda", boardPin: "A4" },
      { id: "scl", componentId: "weather-display", pin: "scl", boardPin: "A5" },
    ],
    simulationState: { componentState: { "weather-display": { LASTTEXT: "Quick preview text" } } },
  };
  const sourceHash = "weather-source-hash";
  const artifact: FirmwareArtifact = {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId: "weather-runtime-fixture",
    format: "intel-hex",
    intelHex: ":00000001FF\n",
    diagnostics: [],
    manifest: {
      sourceHash,
      fqbn: "arduino:avr:uno",
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: { "DHT sensor library": "1.4.7", "LiquidCrystal I2C": "1.1.2" },
    },
  };
  return { project, artifact, expectedSourceHash: sourceHash };
}

describe("compiled Weather protocol state", () => {
  beforeEach(() => {
    fixtureState.dhtOptions.length = 0;
    fixtureState.dhtReadings.length = 0;
    fixtureState.peripheralCount = 0;
  });

  it("attaches project-configured DHT22 and I2C LCD peripherals and ignores stale preview text", () => {
    const runtime = new CompiledUnoFirmwareRuntime(weatherSession(), "main-thread");

    expect(fixtureState.dhtOptions).toEqual([{ pin: "D4", type: "DHT22", humidity: 45, temperatureC: 22 }]);
    expect(fixtureState.peripheralCount).toBe(2);
    expect(runtime.snapshot().componentState["weather-display"]?.lastText).toBeUndefined();

    runtime.run();
    const rendered = runtime.advanceMicroseconds(1_000);
    expect(rendered.componentState["weather-display"]?.lastText).toBe("Temp + humidity");

    const reset = runtime.reset();
    expect(reset.componentState["weather-display"]?.lastText).toBeUndefined();
  });

  it("updates the timed DHT peripheral and restores its configured reading on reset", () => {
    const runtime = new CompiledUnoFirmwareRuntime(weatherSession(), "main-thread");

    expect(runtime.setDhtReading("weather-sensor", { temperatureC: 31 }).componentState["weather-sensor"]).toMatchObject({
      temperatureC: 31,
      humidity: 45,
    });
    expect(runtime.setDhtReading("weather-sensor", { humidity: 76 }).componentState["weather-sensor"]).toMatchObject({
      temperatureC: 31,
      humidity: 76,
    });
    expect(fixtureState.dhtReadings).toEqual([
      { humidity: 45, temperatureC: 31 },
      { humidity: 76, temperatureC: 31 },
    ]);

    expect(runtime.reset().componentState["weather-sensor"]).toMatchObject({ temperatureC: 22, humidity: 45 });
    expect(fixtureState.dhtReadings.at(-1)).toEqual({ humidity: 45, temperatureC: 22 });
    expect(() => runtime.setDhtReading("weather-sensor", { humidity: 101 })).toThrow("humidity");
  });

  it.each(["weather-dht-ground-wire", "weather-dht-signal-wire"])("omits the DHT responder but keeps the LCD with %s open", (wire) => {
    const project = deleteCircuitWire(starterProjects.dhtDisplay, wire);
    new CompiledUnoFirmwareRuntime({ ...weatherSession(), project }, "main-thread");

    expect(fixtureState.dhtOptions).toEqual([]);
    expect(fixtureState.peripheralCount).toBe(1);
  });

  it("keeps the DHT responder but clears the LCD when an LCD wire is open", () => {
    for (const wire of ["weather-lcd-ground-wire", "weather-lcd-power-wire", "weather-i2c-sda-wire", "weather-i2c-scl-wire"]) {
      const project = deleteCircuitWire(starterProjects.dhtDisplay, wire);
      const display = project.components.find((component) => component.componentId === "lcd-1602-i2c")!;
      project.simulationState = { componentState: { [display.id]: { LASTTEXT: "Previously displayed" } } };
      const runtime = new CompiledUnoFirmwareRuntime({ ...weatherSession(), project }, "main-thread");

      expect(fixtureState.peripheralCount).toBe(1);
      expect(runtime.snapshot().componentState[display.id]?.LASTTEXT).toBeUndefined();
      expect(runtime.snapshot().componentState[display.id]?.lastText).toBeUndefined();
    }
  });
});
