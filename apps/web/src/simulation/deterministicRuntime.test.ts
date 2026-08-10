import { describe, expect, it } from "vitest";
import type { ProjectDocument } from "@abl/block-schema";
import { catalog, starterProjects } from "@abl/catalog";
import { DeterministicSimulationRuntime } from "./deterministicRuntime";
import { toCircuitRuntimeSnapshot, toPersistedSimulationState } from "./legacyAdapter";
import type { SimulationSessionConfig } from "./protocol";

function sessionConfig(project: ProjectDocument = starterProjects.buttonLed, seed = 1234): SimulationSessionConfig {
  return {
    project: {
      components: project.components,
      program: project.program,
      pinAssignments: project.pinAssignments,
      connections: project.connections,
      simulationState: project.simulationState
    },
    definitions: catalog.components,
    initialState: project.simulationState,
    seed
  };
}

describe("deterministic simulation runtime", () => {
  it("advances an explicit virtual clock and rewinds it on reset", () => {
    const runtime = new DeterministicSimulationRuntime(sessionConfig(), "main-thread");

    expect(runtime.getSnapshot()).toMatchObject({
      lifecycle: "ready",
      running: false,
      speed: 1,
      virtualTimeUs: 0
    });

    runtime.setSpeed(2);
    runtime.run();
    const advanced = runtime.advance(2_500, 10);
    expect(advanced.virtualTimeUs).toBe(5_000);
    expect(advanced.lifecycle).toBe("running");

    runtime.pause();
    expect(runtime.advance(50_000).virtualTimeUs).toBe(5_000);

    const stepped = runtime.step();
    expect(stepped.virtualTimeUs).toBe(6_000);
    expect(stepped.lifecycle).toBe("paused");

    const reset = runtime.reset();
    expect(reset.virtualTimeUs).toBe(0);
    expect(reset.lifecycle).toBe("ready");
    expect(reset.pendingInputs).toEqual([]);
    expect(reset.serial).toEqual([]);
  });

  it("returns persisted and live state to one cold snapshot while preserving component pin metadata", () => {
    const buttonId = starterProjects.buttonLed.components[0]?.id ?? "";
    const ledId = starterProjects.buttonLed.components[1]?.id ?? "";
    const project: ProjectDocument = {
      ...starterProjects.buttonLed,
      simulationState: {
        pinValues: { "2": "LOW", "8": "HIGH" },
        componentState: {
          [buttonId]: { state: "LOW" },
          [ledId]: { VALUE: "HIGH" }
        },
        serialLog: ["persisted output"],
        running: true,
        stepIndex: 12,
        delayRemainingMs: 25
      }
    };
    const runtime = new DeterministicSimulationRuntime(sessionConfig(project), "main-thread");

    runtime.run();
    runtime.advance(10_000, 20);
    runtime.scheduleInput(20_000, { kind: "pin", pin: "2" }, "HIGH");
    const traceBeforeReset = runtime.getTrace();
    const reset = runtime.reset();
    const traceAfterReset = runtime.getTrace();

    expect(reset).toMatchObject({
      lifecycle: "ready",
      running: false,
      virtualTimeUs: 0,
      pins: {},
      serial: [],
      pendingInputs: [],
      stepIndex: 0,
      delayRemainingMs: 0
    });
    for (const component of project.components) {
      expect(reset.components[component.id]).toMatchObject(component.pins);
    }
    expect(reset.components[ledId]?.VALUE).toBeUndefined();
    expect(reset.components[buttonId]?.state).toBeUndefined();
    expect(reset.components[buttonId]?.STATE).toBeUndefined();
    expect(traceAfterReset.digest).not.toBe(traceBeforeReset.digest);
    expect(traceAfterReset.events.at(-1)).toMatchObject({ kind: "reset", atUs: 0 });
  });

  it("applies timestamped inputs by virtual time and stable insertion order", () => {
    const runtime = new DeterministicSimulationRuntime(sessionConfig(), "worker");
    const first = runtime.scheduleInput(2_000, { kind: "pin", pin: "2" }, "HIGH");
    const second = runtime.scheduleInput(2_000, { kind: "pin", pin: "2" }, "LOW");

    expect(first.sequence).toBeLessThan(second.sequence);
    expect(runtime.getSnapshot().pendingInputs.map((input) => input.id)).toEqual([first.id, second.id]);

    runtime.run();
    const snapshot = runtime.advance(2_000, 20);
    expect(snapshot.virtualTimeUs).toBe(2_000);
    expect(snapshot.pins["2"]).toBe("LOW");
    expect(snapshot.pendingInputs).toEqual([]);

    const applied = runtime
      .getTrace()
      .events.filter((event) => event.kind === "input-applied")
      .map((event) => event.detail.id);
    expect(applied).toEqual([first.id, second.id]);
  });

  it("clamps past inputs to now without moving virtual time backward", () => {
    const runtime = new DeterministicSimulationRuntime(sessionConfig(), "main-thread");
    runtime.run();
    runtime.advance(10_000);

    const input = runtime.scheduleInput(5, { kind: "component", componentId: "button", key: "state" }, "LOW");
    const snapshot = runtime.getSnapshot();

    expect(input.requestedAtUs).toBe(5);
    expect(input.atUs).toBe(10_000);
    expect(snapshot.virtualTimeUs).toBe(10_000);
    expect(snapshot.pendingInputs).toEqual([]);
  });

  it("returns serial, pin, and component snapshots from one deterministic state", () => {
    const runtime = new DeterministicSimulationRuntime(sessionConfig(), "worker");
    const ledId = starterProjects.buttonLed.components[1]?.id ?? "";

    runtime.scheduleInput(0, { kind: "pin", pin: "2" }, "LOW");
    const snapshot = runtime.step();

    expect(snapshot.pins["2"]).toBe("LOW");
    expect(snapshot.pins["8"]).toBe("HIGH");
    expect(snapshot.components[ledId]).toMatchObject({ VALUE: "HIGH" });
    expect(snapshot.serial.some((event) => event.text.includes("pressed"))).toBe(true);
    expect(snapshot.serial.every((event) => event.atUs <= snapshot.virtualTimeUs)).toBe(true);
  });

  it("reports worker isolation and the behavioral fidelity boundary explicitly", () => {
    const capabilities = new DeterministicSimulationRuntime(sessionConfig(), "worker").getCapabilities();

    expect(capabilities).toMatchObject({
      backend: "behavioral-ir-v1",
      isolation: "worker",
      deterministic: true,
      virtualTimeUnit: "microsecond",
      supports: {
        scheduledInputs: true,
        seededTrace: true,
        compiledHex: false
      },
      fidelity: {
        digitalIo: "behavioral",
        timing: "partial",
        compiledFirmware: "unsupported",
        electricalPhysics: "unsupported"
      }
    });
    expect(capabilities.limitations.join(" ")).toContain("compiled AVR firmware");
  });

  it("produces identical traces for the same seed and commands", () => {
    const replay = (seed: number) => {
      const runtime = new DeterministicSimulationRuntime(sessionConfig(starterProjects.buttonLed, seed), "main-thread");
      runtime.setSpeed(1.5);
      runtime.scheduleInput(500, { kind: "pin", pin: "2" }, "LOW");
      runtime.run();
      runtime.advance(1_000, 20);
      runtime.pause();
      return runtime.getTrace();
    };

    const first = replay(99);
    const second = replay(99);
    const otherSeed = replay(100);

    expect(second).toEqual(first);
    expect(otherSeed.digest).not.toBe(first.digest);
    expect(first.eventCount).toBe(first.events.length);
  });

  it("clears queued work and rejects commands after disposal", () => {
    const runtime = new DeterministicSimulationRuntime(sessionConfig(), "main-thread");
    runtime.scheduleInput(5_000, { kind: "pin", pin: "2" }, "LOW");

    expect(runtime.dispose()).toMatchObject({ lifecycle: "disposed", pendingInputs: [] });
    expect(() => runtime.run()).toThrow("disposed");
    expect(runtime.dispose().lifecycle).toBe("disposed");
  });

  it("provides a lossless state bridge for the current App persistence and display shape", () => {
    const runtime = new DeterministicSimulationRuntime(sessionConfig(), "main-thread");
    runtime.scheduleInput(0, { kind: "pin", pin: "2" }, "LOW");
    const snapshot = runtime.step();

    expect(toCircuitRuntimeSnapshot(snapshot)).toMatchObject({
      pinValues: snapshot.pins,
      componentState: snapshot.components,
      running: false,
      stepIndex: snapshot.stepIndex
    });
    expect(toPersistedSimulationState(snapshot)).toMatchObject({
      pinValues: snapshot.pins,
      componentState: snapshot.components,
      running: false
    });
  });
});
