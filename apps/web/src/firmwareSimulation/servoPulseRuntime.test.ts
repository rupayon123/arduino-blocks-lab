import type { ProjectDocument } from "@abl/block-schema";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMPILER_CONTRACT_VERSION, type FirmwareArtifact } from "../compilerAdapter";
import type { PreparedFirmwareSimulationSessionConfig } from "./protocol";
import { CompiledUnoFirmwareRuntime } from "./runtime";

const pulseTimeline = [
  // D9 follows the pulse widths emitted by Arduino Servo's default calibration,
  // with small instruction-boundary jitter around 0, 90, and 180 degrees.
  { pin: "D9", cycle: 16_000, microseconds: 1_000, value: true },
  { pin: "D9", cycle: 24_688, microseconds: 1_543, value: false },
  { pin: "D9", cycle: 336_000, microseconds: 21_000, value: true },
  { pin: "D9", cycle: 359_600, microseconds: 22_475, value: false },
  { pin: "D9", cycle: 656_000, microseconds: 41_000, value: true },
  { pin: "D9", cycle: 694_432, microseconds: 43_402, value: false },
  // A second independent servo channel proves state is tracked per component.
  { pin: "D10", cycle: 32_000, microseconds: 2_000, value: true },
  { pin: "D10", cycle: 55_552, microseconds: 3_472, value: false }
] as const;

vi.mock("@abl/avr-simulator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@abl/avr-simulator")>();

  class PulseFixtureFirmwareRuntime {
    private timeUs = 0;

    constructor(_intelHex: string) {}

    reset() {
      this.timeUs = 0;
      return this.snapshot();
    }

    advanceMicroseconds(durationUs: number) {
      this.timeUs += durationUs;
      return this.snapshot();
    }

    scheduleDigitalInput() {}

    scheduleAnalogInput() {}

    snapshot() {
      const transitions = pulseTimeline
        .filter((transition) => transition.microseconds <= this.timeUs)
        .slice()
        .sort((left, right) => left.cycle - right.cycle);
      const pinValue = (pin: "D9" | "D10") =>
        [...transitions].reverse().find((transition) => transition.pin === pin)?.value ?? false;

      return {
        cycles: this.timeUs * 16,
        virtualTimeUs: this.timeUs,
        digitalPins: {
          D9: { mode: "output" as const, value: pinValue("D9") },
          D10: { mode: "output" as const, value: pinValue("D10") }
        },
        analogInputs: {},
        serialLog: [],
        transitions,
        partialSerialLine: "",
        droppedEvents: 0
      };
    }
  }

  return { ...actual, UnoFirmwareRuntime: PulseFixtureFirmwareRuntime };
});

function servoComponent(id: string, signal: number) {
  return {
    id,
    componentId: "servo",
    label: id,
    pins: { signal }
  };
}

function session(components = [servoComponent("servo-a", 9)]): PreparedFirmwareSimulationSessionConfig {
  const project: ProjectDocument = {
    schemaVersion: "2.0.0",
    name: "Compiled servo pulses",
    boardId: "arduino-uno",
    components,
    program: [],
    simulationState: {
      componentState: Object.fromEntries(components.map((component) => [component.id, { ANGLE: 77 }]))
    }
  };
  const sourceHash = "fixture-source-hash";
  const artifact: FirmwareArtifact = {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId: "servo-pulse-fixture",
    format: "intel-hex",
    intelHex: ":00000001FF\n",
    diagnostics: [],
    manifest: {
      sourceHash,
      fqbn: "arduino:avr:uno",
      toolchainProfile: "arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: { Servo: "1.3.0" }
    }
  };
  return { project, artifact, expectedSourceHash: sourceHash };
}

describe("compiled Uno servo pulse state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("publishes no angle until a complete pulse, then decodes jittered 0, 90, and 180 degree pulses", () => {
    const runtime = new CompiledUnoFirmwareRuntime(session(), "main-thread");

    expect(runtime.snapshot().componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW" });

    runtime.run();
    const risingOnly = runtime.advanceMicroseconds(1_000);
    expect(risingOnly.componentState["servo-a"]).toEqual({ signal: "HIGH", value: "HIGH" });

    const minimum = runtime.advanceMicroseconds(543);
    expect(minimum.componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW", angle: 0 });
    expect(runtime.snapshot().componentState["servo-a"]?.angle).toBe(0);

    const nextRisingEdge = runtime.advanceMicroseconds(19_457);
    expect(nextRisingEdge.componentState["servo-a"]).toEqual({ signal: "HIGH", value: "HIGH", angle: 0 });
    const midpoint = runtime.advanceMicroseconds(1_475);
    expect(midpoint.componentState["servo-a"]?.angle).toBe(90);

    runtime.advanceMicroseconds(18_525);
    const maximum = runtime.advanceMicroseconds(2_402);
    expect(maximum.componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW", angle: 180 });
  });

  it("tracks each servo signal independently and leaves its raw signal value intact", () => {
    const runtime = new CompiledUnoFirmwareRuntime(
      session([servoComponent("servo-a", 9), servoComponent("servo-b", 10)]),
      "main-thread"
    );

    runtime.run();
    const snapshot = runtime.advanceMicroseconds(3_472);

    expect(snapshot.componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW", angle: 0 });
    expect(snapshot.componentState["servo-b"]).toEqual({ signal: "LOW", value: "LOW", angle: 90 });
    expect(snapshot.pinValues.D9).toBe("LOW");
    expect(snapshot.pinValues.D10).toBe("LOW");
  });

  it("clears the measured angle and any partial pulse on cold reset, then replays deterministically", () => {
    const runtime = new CompiledUnoFirmwareRuntime(session(), "main-thread");
    runtime.run();
    expect(runtime.advanceMicroseconds(1_543).componentState["servo-a"]?.angle).toBe(0);

    const reset = runtime.reset();
    expect(reset.virtualTimeUs).toBe(0);
    expect(reset.running).toBe(false);
    expect(reset.componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW" });

    runtime.run();
    expect(runtime.advanceMicroseconds(1_000).componentState["servo-a"]?.angle).toBeUndefined();
    const partialReset = runtime.reset();
    expect(partialReset.componentState["servo-a"]?.angle).toBeUndefined();

    runtime.run();
    expect(runtime.advanceMicroseconds(543).componentState["servo-a"]?.angle).toBeUndefined();
    expect(runtime.advanceMicroseconds(457).componentState["servo-a"]?.angle).toBeUndefined();
    expect(runtime.advanceMicroseconds(543).componentState["servo-a"]?.angle).toBe(0);
  });
});
