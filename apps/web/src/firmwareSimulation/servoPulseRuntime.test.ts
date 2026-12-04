import type { ProjectDocument } from "@abl/block-schema";
import type { FirmwareGpioEvent, FirmwarePeripheralHost, UnoFirmwareRuntimeOptions } from "@abl/avr-simulator";
import { starterProjects } from "@abl/catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteCircuitWire } from "../circuitDocument";
import { COMPILER_CONTRACT_VERSION, type FirmwareArtifact } from "../compilerAdapter";
import type { PreparedFirmwareSimulationSessionConfig } from "./protocol";
import { CompiledUnoFirmwareRuntime } from "./runtime";

const pulseTimeline: readonly (Pick<FirmwareGpioEvent, "pin" | "cycle" | "microseconds"> & { value: boolean })[] = [
  // D9 follows the pulse widths emitted by Arduino Servo's default calibration,
  // with small instruction-boundary jitter around 0, 90, and 180 degrees.
  { pin: "D9", cycle: 16_000, microseconds: 1_000, value: true },
  { pin: "D9", cycle: 24_688, microseconds: 1_543, value: false },
  { pin: "D9", cycle: 336_000, microseconds: 21_000, value: true },
  { pin: "D9", cycle: 359_600, microseconds: 22_475, value: false },
  { pin: "D9", cycle: 656_000, microseconds: 41_000, value: true },
  { pin: "D9", cycle: 694_432, microseconds: 43_402, value: false },
  { pin: "D9", cycle: 976_000, microseconds: 61_000, value: true },
  { pin: "D9", cycle: 1_014_400, microseconds: 63_400, value: false },
  { pin: "D9", cycle: 1_296_000, microseconds: 81_000, value: true },
  { pin: "D9", cycle: 1_297_600, microseconds: 81_100, value: false },
  // A second independent servo channel proves state is tracked per component.
  { pin: "D10", cycle: 32_000, microseconds: 2_000, value: true },
  { pin: "D10", cycle: 55_552, microseconds: 3_472, value: false },
  ...Array.from({ length: 260 }, (_, index) => {
    const riseUs = 100_000 + index * 4_000;
    const fallUs = riseUs + (index % 2 === 0 ? 544 : 2_400);
    return [
      { pin: "D9" as const, cycle: riseUs * 16, microseconds: riseUs, value: true },
      { pin: "D9" as const, cycle: fallUs * 16, microseconds: fallUs, value: false },
    ];
  }).flat()
];

vi.mock("@abl/avr-simulator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@abl/avr-simulator")>();

  class PulseFixtureFirmwareRuntime {
    private timeUs = 0;
    private readonly listeners = new Set<(event: FirmwareGpioEvent) => void>();

    constructor(_intelHex: string, options: UnoFirmwareRuntimeOptions) {
      const host = {
        onGpioChange: (listener: (event: FirmwareGpioEvent) => void) => {
          this.listeners.add(listener);
          return () => { this.listeners.delete(listener); };
        }
      } as FirmwarePeripheralHost;
      for (const peripheral of options.peripherals ?? []) peripheral.connect(host);
    }

    reset() {
      this.timeUs = 0;
      return this.snapshot();
    }

    advanceMicroseconds(durationUs: number) {
      const startUs = this.timeUs;
      this.timeUs += durationUs;
      for (const edge of pulseTimeline.filter((entry) => entry.microseconds > startUs && entry.microseconds <= this.timeUs)
        .sort((left, right) => left.cycle - right.cycle)) {
        const event: FirmwareGpioEvent = {
          pin: edge.pin,
          cycle: edge.cycle,
          microseconds: edge.microseconds,
          previous: { mode: "output", value: !edge.value },
          current: { mode: "output", value: edge.value }
        };
        for (const listener of this.listeners) listener(event);
      }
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

  it.each(["power", "ground"])("keeps capturing D9 but the servo cannot decode it without its %s wire", (rail) => {
    const wired = starterProjects.servoKnob;
    const servo = wired.components.find((component) => component.componentId === "servo")!;
    const project = deleteCircuitWire(wired, `servo-knob-servo-${rail}-wire`);
    const runtime = new CompiledUnoFirmwareRuntime({ ...session(), project }, "main-thread");
    runtime.run();
    const snapshot = runtime.advanceMicroseconds(1_543);

    expect(snapshot.pinTransitions?.filter((event) => event.pin === "D9").map((event) => event.value)).toEqual([true, false]);
    expect(snapshot.componentState[servo.id]).toMatchObject({ signal: "LOW" });
    expect(snapshot.componentState[servo.id]).not.toHaveProperty("angle");
    expect(snapshot.componentState[servo.id]).not.toHaveProperty("pulseWidthUs");
    expect(snapshot.servoCommandHistory?.[servo.id]).toBeUndefined();
  });

  it("keeps capturing D9 without decoding pulses at a disconnected servo signal terminal", () => {
    const wired = starterProjects.servoKnob;
    const servo = wired.components.find((component) => component.componentId === "servo")!;
    const project = deleteCircuitWire(wired, "servo-knob-signal-wire");
    const runtime = new CompiledUnoFirmwareRuntime({ ...session(), project }, "main-thread");
    runtime.run();
    const snapshot = runtime.advanceMicroseconds(1_543);

    expect(snapshot.pinTransitions?.filter((event) => event.pin === "D9").map((event) => event.value)).toEqual([true, false]);
    expect(snapshot.componentState[servo.id]).not.toHaveProperty("angle");
    expect(snapshot.componentState[servo.id]).not.toHaveProperty("pulseWidthUs");
    expect(snapshot.servoCommandHistory?.[servo.id]).toBeUndefined();
  });

  it("publishes no angle until a complete pulse, then decodes jittered 0, 90, and 180 degree pulses", () => {
    const runtime = new CompiledUnoFirmwareRuntime(session(), "main-thread");

    expect(runtime.snapshot().componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW" });

    runtime.run();
    const risingOnly = runtime.advanceMicroseconds(1_000);
    expect(risingOnly.componentState["servo-a"]).toEqual({ signal: "HIGH", value: "HIGH" });
    expect(risingOnly.servoCommandHistory).toEqual({});

    const minimum = runtime.advanceMicroseconds(543);
    expect(minimum.componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW", angle: 0, pulseWidthUs: 543 });
    expect(minimum.servoCommandHistory?.["servo-a"]?.changes).toEqual([
      { pin: "D9", cycle: 24_688, atUs: 1543, angle: 0, pulseWidthUs: 543 }
    ]);
    expect(runtime.snapshot().componentState["servo-a"]?.angle).toBe(0);

    const nextRisingEdge = runtime.advanceMicroseconds(19_457);
    expect(nextRisingEdge.componentState["servo-a"]).toEqual({ signal: "HIGH", value: "HIGH", angle: 0, pulseWidthUs: 543 });
    const midpoint = runtime.advanceMicroseconds(1_475);
    expect(midpoint.componentState["servo-a"]).toMatchObject({ angle: 90, pulseWidthUs: 1475 });

    runtime.advanceMicroseconds(18_525);
    const maximum = runtime.advanceMicroseconds(2_402);
    expect(maximum.componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW", angle: 180, pulseWidthUs: 2402 });
    expect(maximum.servoCommandHistory?.["servo-a"]?.changes.map(({ angle, atUs }) => [angle, atUs]))
      .toEqual([[0, 1543], [90, 22_475], [180, 43_402]]);

    const repeated = runtime.advanceMicroseconds(19_998);
    expect(repeated.componentState["servo-a"]?.pulseWidthUs).toBe(2400);
    expect(repeated.servoCommandHistory).toEqual(maximum.servoCommandHistory);
    const invalid = runtime.advanceMicroseconds(17_700);
    expect(invalid.componentState["servo-a"]?.pulseWidthUs).toBe(2400);
    expect(invalid.servoCommandHistory).toEqual(maximum.servoCommandHistory);
  });

  it("tracks each servo signal independently and leaves its raw signal value intact", () => {
    const runtime = new CompiledUnoFirmwareRuntime(
      session([servoComponent("servo-a", 9), servoComponent("servo-b", 10)]),
      "main-thread"
    );

    runtime.run();
    const snapshot = runtime.advanceMicroseconds(3_472);

    expect(snapshot.componentState["servo-a"]).toEqual({ signal: "LOW", value: "LOW", angle: 0, pulseWidthUs: 543 });
    expect(snapshot.componentState["servo-b"]).toEqual({ signal: "LOW", value: "LOW", angle: 90, pulseWidthUs: 1472 });
    expect(snapshot.servoCommandHistory).toEqual({
      "servo-a": { changes: [{ pin: "D9", cycle: 24_688, atUs: 1543, angle: 0, pulseWidthUs: 543 }], truncated: false },
      "servo-b": { changes: [{ pin: "D10", cycle: 55_552, atUs: 3472, angle: 90, pulseWidthUs: 1472 }], truncated: false }
    });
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
    expect(reset.servoCommandHistory).toEqual({});

    runtime.run();
    expect(runtime.advanceMicroseconds(1_000).componentState["servo-a"]?.angle).toBeUndefined();
    const partialReset = runtime.reset();
    expect(partialReset.componentState["servo-a"]?.angle).toBeUndefined();

    runtime.run();
    expect(runtime.advanceMicroseconds(543).componentState["servo-a"]?.angle).toBeUndefined();
    expect(runtime.advanceMicroseconds(457).componentState["servo-a"]?.angle).toBeUndefined();
    expect(runtime.advanceMicroseconds(543).componentState["servo-a"]?.angle).toBe(0);
  });

  it("retains the most recent 256 changes and keeps earlier snapshots intact", () => {
    const runtime = new CompiledUnoFirmwareRuntime(session(), "main-thread");
    runtime.run();
    const initial = runtime.advanceMicroseconds(81_100).servoCommandHistory?.["servo-a"];
    for (let step = 0; step < 11; step += 1) runtime.advanceMicroseconds(100_000);

    const history = runtime.snapshot().servoCommandHistory?.["servo-a"];
    expect(initial?.changes.map(({ atUs }) => atUs)).toEqual([1543, 22_475, 43_402]);
    expect(initial?.truncated).toBe(false);
    expect(history?.truncated).toBe(true);
    expect(history?.changes).toHaveLength(256);
    expect(history?.changes.at(0)?.atUs).toBe(116_544);
    expect(history?.changes.at(-1)?.atUs).toBe(1_138_400);
    expect(history?.changes.every((change, index, changes) => change.cycle > (changes[index - 1]?.cycle ?? -1))).toBe(true);
    expect(runtime.reset().servoCommandHistory).toEqual({});
  });
});
