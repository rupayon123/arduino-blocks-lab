import type { ProjectDocument } from "@abl/block-schema";
import { starterProjects } from "@abl/catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMPILER_CONTRACT_VERSION, type FirmwareArtifact } from "../compilerAdapter";
import { deleteCircuitWire } from "../circuitDocument";
import type { PreparedFirmwareSimulationSessionConfig } from "./protocol";
import { CompiledUnoFirmwareRuntime } from "./runtime";

type FixturePeripheral = {
  connect(host: unknown): void | (() => void);
  reset?(host: unknown): void;
};

const fixtureState = vi.hoisted(() => ({
  hcOptions: [] as Array<{
    triggerPin: string | number;
    echoPin: string | number;
    distanceCm: number;
  }>,
  distanceUpdates: [] as number[],
  echoUpdates: [] as boolean[],
  peripheralCount: 0,
}));

vi.mock("@abl/avr-simulator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@abl/avr-simulator")>();

  class HcSr04FixturePeripheral {
    constructor(options: {
      triggerPin: string | number;
      echoPin: string | number;
      distanceCm: number;
    }) {
      fixtureState.hcOptions.push(options);
    }
    connect() {}
    reset() {}
    getMeasurement() { return undefined; }
    setEchoEnabled(enabled: boolean) { fixtureState.echoUpdates.push(enabled); }
    setDistanceCm(distanceCm: number) {
      if (!Number.isFinite(distanceCm) || distanceCm < 2 || distanceCm > 400) {
        throw new RangeError("HC-SR04 distance must be between 2 and 400 cm");
      }
      fixtureState.distanceUpdates.push(distanceCm);
    }
  }

  class HcFixtureFirmwareRuntime {
    private readonly peripherals: FixturePeripheral[];

    constructor(_intelHex: string, options: { peripherals?: FixturePeripheral[] } = {}) {
      this.peripherals = [...(options.peripherals ?? [])];
      fixtureState.peripheralCount = this.peripherals.length;
      for (const peripheral of this.peripherals) peripheral.connect({});
    }

    reset() {
      for (const peripheral of this.peripherals) peripheral.reset?.({});
      return this.snapshot();
    }

    advanceMicroseconds() {
      return this.snapshot();
    }

    setDigitalInput() {}
    setAnalogInput() {}
    scheduleDigitalInput() {}
    scheduleAnalogInput() {}

    snapshot() {
      return {
        cycles: 0,
        virtualTimeUs: 0,
        digitalPins: {
          D6: { mode: "output" as const, value: false },
          D7: { mode: "input" as const, value: false },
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
    HcSr04Peripheral: HcSr04FixturePeripheral,
    UnoFirmwareRuntime: HcFixtureFirmwareRuntime,
  };
});

function session(project: ProjectDocument): PreparedFirmwareSimulationSessionConfig {
  const sourceHash = "hc-sr04-source";
  const artifact: FirmwareArtifact = {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId: "hc-sr04-fixture",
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
      libraryVersions: {},
    },
  };
  return { project, artifact, expectedSourceHash: sourceHash };
}

function project(connections: ProjectDocument["connections"]): ProjectDocument {
  return {
    schemaVersion: "2.0.0",
    name: "HC-SR04",
    boardId: "arduino-uno",
    components: [
      {
        id: "distance-sensor",
        componentId: "ultrasonic-hcsr04",
        label: "Distance Sensor",
        pins: { trigger: 6, echo: 7, power: "5V", ground: "GND" },
      },
    ],
    program: [],
    connections,
  };
}

const correctConnections: NonNullable<ProjectDocument["connections"]> = [
  { id: "trigger", componentId: "distance-sensor", pin: "trigger", boardPin: "6" },
  { id: "echo", componentId: "distance-sensor", pin: "echo", boardPin: "7" },
  { id: "power", componentId: "distance-sensor", pin: "power", boardPin: "5V" },
  { id: "ground", componentId: "distance-sensor", pin: "ground", boardPin: "GND" },
];

describe("compiled HC-SR04 project peripheral", () => {
  beforeEach(() => {
    fixtureState.hcOptions.length = 0;
    fixtureState.distanceUpdates.length = 0;
    fixtureState.echoUpdates.length = 0;
    fixtureState.peripheralCount = 0;
  });

  it("attaches only the explicitly wired sensor and updates every subsequent target distance", () => {
    const runtime = new CompiledUnoFirmwareRuntime(session(project(correctConnections)), "main-thread");

    expect(fixtureState.hcOptions).toEqual([
      { triggerPin: "D6", echoPin: "D7", distanceCm: 42 },
    ]);
    expect(fixtureState.peripheralCount).toBe(1);
    expect(runtime.snapshot().componentState["distance-sensor"]?.targetDistanceCm).toBe(42);

    expect(runtime.setUltrasonicDistance("distance-sensor", 20).componentState["distance-sensor"]?.targetDistanceCm).toBe(20);
    expect(runtime.setUltrasonicDistance("distance-sensor", 200).componentState["distance-sensor"]?.targetDistanceCm).toBe(200);
    expect(fixtureState.distanceUpdates).toEqual([20, 200]);
    expect(() => runtime.setUltrasonicDistance("distance-sensor", 401)).toThrow("between 2 and 400");

    runtime.setUltrasonicEcho("distance-sensor", false);
    expect(fixtureState.echoUpdates).toEqual([false]);
    runtime.reset();
    expect(fixtureState.echoUpdates).toEqual([false, true]);
    expect(fixtureState.distanceUpdates.at(-1)).toBe(42);
    expect(runtime.snapshot().componentState["distance-sensor"]?.targetDistanceCm).toBe(42);
  });

  it("does not attach a responder when signal pins are swapped or power is unwired", () => {
    const swapped = correctConnections.map((connection) =>
      connection.pin === "trigger"
        ? { ...connection, boardPin: "7" }
        : connection.pin === "echo"
          ? { ...connection, boardPin: "6" }
          : connection
    );
    new CompiledUnoFirmwareRuntime(session(project(swapped)), "main-thread");
    expect(fixtureState.hcOptions).toEqual([]);
    expect(fixtureState.peripheralCount).toBe(0);

    new CompiledUnoFirmwareRuntime(
      session(project(correctConnections.filter((connection) => connection.pin !== "ground"))),
      "main-thread"
    );
    expect(fixtureState.hcOptions).toEqual([]);
    expect(fixtureState.peripheralCount).toBe(0);
  });

  it.each(["ultrasonic-trigger-wire", "ultrasonic-echo-wire"])("omits the response when %s is open", (wire) => {
    const disconnected = deleteCircuitWire(starterProjects.ultrasonicDistance, wire);
    new CompiledUnoFirmwareRuntime(session(disconnected), "main-thread");
    expect(fixtureState.peripheralCount).toBe(0);
    expect(fixtureState.hcOptions).toEqual([]);
  });
});
