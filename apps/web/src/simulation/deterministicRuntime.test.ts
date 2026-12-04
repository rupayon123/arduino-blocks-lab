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
  it.each([["5V", 1023], ["3V3", 675]] as const)("reads a wired %s rail on the Uno ADC", (rail, counts) => {
    const project: ProjectDocument = {
      ...starterProjects.voltageDivider,
      components: [],
      nets: [{
        id: "rail-sample",
        endpoints: [
          { id: "source", kind: "board-pin", boardId: "arduino-uno", pin: rail },
          { id: "sample", kind: "board-pin", boardId: "arduino-uno", pin: "D14" }
        ],
        wires: [{ id: "sample-wire", fromEndpointId: "source", toEndpointId: "sample", color: "red", controlPoints: [] }]
      }],
      program: [
        { kind: "pin-mode", pin: "A0", mode: "INPUT" },
        { kind: "read-analog-serial", pin: "0", label: "Rail" },
        { kind: "pin-mode", pin: "D14", mode: "OUTPUT" },
        { kind: "digital-write", pin: "A0", value: "LOW" },
        { kind: "read-analog-serial", pin: "A0", label: "Driven" },
        { kind: "pin-mode", pin: "D14", mode: "INPUT_PULLUP" },
        { kind: "read-analog-serial", pin: "A0", label: "Rail again" }
      ]
    };
    const runtime = new DeterministicSimulationRuntime({ ...sessionConfig(project), project }, "worker");
    const volts = rail === "5V" ? 5 : 3.3;
    expect(toCircuitRuntimeSnapshot(runtime.step()).supplyVoltagesByNet).toEqual({ "rail-sample": volts });
    expect(runtime.step().serial.at(-1)?.text).toBe(`Rail: ${counts}`);
    expect(toCircuitRuntimeSnapshot(runtime.step()).supplyVoltagesByNet).toEqual({});
    runtime.step();
    expect(runtime.step().serial.at(-1)?.text).toBe("Driven: 0");
    expect(toCircuitRuntimeSnapshot(runtime.step()).supplyVoltagesByNet).toEqual({ "rail-sample": volts });
    expect(runtime.step().serial.at(-1)?.text).toBe(`Rail again: ${counts}`);
  });

  it("finishes a paused wait at its boundary without executing the next block", () => {
    const project = starterProjects.blink;
    const runtime = new DeterministicSimulationRuntime({ ...sessionConfig(project), project }, "worker");
    expect(runtime.finishWait().virtualTimeUs).toBe(0);
    expect(runtime.step().pinOutputs["13"]).toBe("HIGH");
    const waiting = runtime.step();
    expect(waiting.delayRemainingMs).toBe(1000);
    const endUs = waiting.virtualTimeUs + 1_000_000;
    runtime.scheduleInput(12_345, { kind: "pin", pin: "D2" }, "HIGH");
    runtime.scheduleInput(endUs, { kind: "pin", pin: "D3" }, "HIGH");
    const later = runtime.scheduleInput(endUs + 1, { kind: "pin", pin: "D4" }, "HIGH");
    runtime.setSpeed(0.25);

    const finished = runtime.finishWait();
    expect(finished).toMatchObject({
      virtualTimeUs: endUs,
      delayRemainingMs: 0,
      lifecycle: "paused",
      running: false,
      pins: { "2": "HIGH", "3": "HIGH" },
      pinOutputs: { "13": "HIGH" },
      pendingInputs: [later]
    });
    expect(finished.serial.at(-1)?.text).toBe("delay complete");
    expect(runtime.finishWait().virtualTimeUs).toBe(endUs);
    expect(runtime.step().pinOutputs["13"]).toBe("LOW");
  });

  it("samples driven A0 at the output rail until the sketch releases the divider input", () => {
    const project: ProjectDocument = {
      ...starterProjects.voltageDivider,
      program: [
        { kind: "pin-mode", pin: "A0", mode: "OUTPUT" },
        { kind: "digital-write", pin: "D14", value: "LOW" },
        { kind: "digital-write", pin: "A0", value: "HIGH" },
        { kind: "read-analog-serial", pin: "A0", label: "Driven" },
        { kind: "digital-write", pin: "D14", value: "LOW" },
        { kind: "read-analog-serial", pin: "A0", label: "Driven" },
        { kind: "pin-mode", pin: "A0", mode: "INPUT" },
        { kind: "read-analog-serial", pin: "A0", label: "Released" }
      ]
    };
    const runtime = new DeterministicSimulationRuntime({ ...sessionConfig(project), project }, "worker");
    for (let index = 0; index < 4; index++) runtime.step();
    expect(runtime.getSnapshot().quickDividers).toEqual({});
    expect(runtime.getSnapshot().serial.at(-1)?.text).toBe("Driven: 1023");
    runtime.step();
    expect(runtime.step().serial.at(-1)?.text).toBe("Driven: 0");
    expect(runtime.step().quickDividers?.["divider-junction"]?.junctionVolts).toBe(2.5);
    expect(runtime.step().serial.at(-1)?.text).toBe("Released: 512");
  });

  it("applies the latest queued divider resistance at its virtual-time boundary", () => {
    const project = starterProjects.voltageDivider;
    const runtime = new DeterministicSimulationRuntime({ ...sessionConfig(project), project }, "worker");
    runtime.setDividerResistance({ pin: "A0", upperOhms: 10_000, lowerOhms: 30_000, delayMs: 50 });
    const latest = { pin: "A0", upperOhms: 10_000, lowerOhms: 20_000, delayMs: 250 };
    const queued = runtime.setDividerResistance(latest);
    expect(queued.quickDividers?.["divider-junction"]).toMatchObject({
      junctionVolts: 2.5,
      queued: { upperOhms: 10_000, lowerOhms: 20_000, atUs: 250_000 }
    });
    expect(runtime.advance(250_000).virtualTimeUs).toBe(0);
    runtime.run();
    expect(runtime.advance(249_999).quickDividers?.["divider-junction"]?.junctionVolts).toBe(2.5);
    const applied = runtime.advance(1).quickDividers?.["divider-junction"];
    expect(applied?.junctionVolts).toBeCloseTo(10 / 3);
    expect(applied?.queued).toBeUndefined();
    expect(runtime.getTrace().events.find(event => event.kind === "divider-resistance-changed")?.atUs).toBe(250_000);
    runtime.setDividerResistance(latest);
    const reset = runtime.reset().quickDividers?.["divider-junction"];
    expect(reset?.junctionVolts).toBe(2.5);
    expect(reset?.queued).toBeUndefined();
  });

  it("samples the modeled divider on an Uno analog input and suppresses it under pull-up", () => {
    const project: ProjectDocument = {
      ...starterProjects.voltageDivider,
      program: [
        { kind: "read-analog-serial", pin: "A0", label: "Divider" },
        { kind: "pin-mode", pin: "D14", mode: "INPUT_PULLUP" },
        { kind: "pin-mode", pin: "A0", mode: "INPUT" },
        { kind: "read-analog-serial", pin: "0", label: "Channel" }
      ]
    };
    const runtime = new DeterministicSimulationRuntime({ ...sessionConfig(project), project }, "main-thread");
    expect(toCircuitRuntimeSnapshot(runtime.step()).quickDividers?.["divider-junction"]?.junctionVolts).toBe(2.5);
    expect(runtime.getSnapshot().serial.at(-1)?.text).toBe("Divider: 512");
    const changed = runtime.setDividerResistance({ pin: "A0", upperOhms: 10_000, lowerOhms: 20_000 });
    expect(changed.quickDividers?.["divider-junction"]?.junctionVolts).toBeCloseTo(10 / 3);
    expect(changed.stepIndex).toBe(1);
    expect(() => runtime.setDividerResistance({ pin: "A0", upperOhms: 0, lowerOhms: 1_000 })).toThrow("greater than zero");
    expect(runtime.getSnapshot().quickDividers).toEqual(changed.quickDividers);
    expect(runtime.step().quickDividers).toEqual({});
    expect(runtime.step().quickDividers).toEqual(changed.quickDividers);
    expect(runtime.step().serial.at(-1)?.text).toBe("Channel: 682");
    expect(toPersistedSimulationState(runtime.getSnapshot())).not.toHaveProperty("quickDividers");
    expect(runtime.reset().quickDividers?.["divider-junction"]?.junctionVolts).toBe(2.5);
  });

  it("distinguishes a driven digital level from injected and restored pin values", () => {
    const project: ProjectDocument = {
      ...starterProjects.externalLed,
      program: [
        { kind: "digital-write", pin: "D8", value: "LOW" },
        { kind: "pin-mode", pin: "8", mode: "INPUT_PULLUP" },
        { kind: "digital-write", pin: "8", value: "HIGH" },
        { kind: "analog-write", pin: "9", value: 120 }
      ]
    };
    const runtime = new DeterministicSimulationRuntime(sessionConfig(project), "main-thread");
    runtime.reset({ pinValues: { "8": "HIGH" } });
    expect(runtime.getSnapshot().pins["8"]).toBe("HIGH");
    expect(runtime.getSnapshot().pinOutputs).toEqual({});

    expect(toCircuitRuntimeSnapshot(runtime.step()).pinOutputs).toEqual({ "8": "LOW" });
    runtime.scheduleInput(runtime.getSnapshot().virtualTimeUs, { kind: "pin", pin: "D8" }, "HIGH");
    expect(runtime.getSnapshot().pins["8"]).toBe("HIGH");
    expect(runtime.getSnapshot().pinOutputs).toEqual({ "8": "LOW" });
    expect(runtime.step().pinOutputs).toEqual({});
    expect(runtime.step().pinOutputs).toEqual({});
    expect(runtime.getSnapshot().pins["8"]).toBe("HIGH");
    expect(runtime.step().pinOutputs).toEqual({ "9": 120 });
    expect(toPersistedSimulationState(runtime.getSnapshot())).not.toHaveProperty("pinOutputs");
  });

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

  it("keeps live servo changes in the trace without repeating a held position", () => {
    const project = starterProjects.servoKnob;
    const servo = project.components.find((component) => component.componentId === "servo")!;
    const runtime = new DeterministicSimulationRuntime({ project, definitions: catalog.components }, "main-thread");
    runtime.run();
    for (const [input, angle] of [[512, 90], [1023, 180], [0, 0]] as const) {
      runtime.scheduleInput(runtime.getSnapshot().virtualTimeUs, { kind: "pin", pin: "A0" }, input);
      runtime.advance(60_000, 40);
      const settled = runtime.advance(60_000, 40);
      expect(settled.lifecycle).toBe("running");
      expect(settled.components[servo.id]?.ANGLE).toBe(angle);
    }
    expect(runtime.getSnapshot().serial.map(event => event.text)).toEqual(
      [90, 180, 0].map(angle => `${servo.id}: ${angle} deg`)
    );
  });

  it("keeps button press and release in the trace without repeating a held state", () => {
    const project = starterProjects.buttonLed;
    const button = project.components.find((component) => component.componentId === "button")!;
    const runtime = new DeterministicSimulationRuntime({ project, definitions: catalog.components }, "main-thread");
    runtime.run();
    for (const [input, output] of [["HIGH", "LOW"], ["LOW", "HIGH"], ["HIGH", "LOW"]] as const) {
      runtime.scheduleInput(runtime.getSnapshot().virtualTimeUs, { kind: "pin", pin: "2" }, input);
      runtime.advance(60_000, 40);
      const settled = runtime.advance(60_000, 40);
      expect(settled.lifecycle).toBe("running");
      expect(settled.pinOutputs["8"]).toBe(output);
    }
    expect(runtime.getSnapshot().serial.map(event => event.text)).toEqual(
      ["released", "pressed", "released"].map(state => `${button.id}: ${state}`)
    );
  });

  it("retains repeated explicit Serial prints", () => {
    const project = { ...starterProjects.blink,
      program: [{ kind: "serial-print" as const, value: "Reading", newline: false }]
    };
    const runtime = new DeterministicSimulationRuntime(sessionConfig(project), "main-thread");
    expect(runtime.run(60_000, 3).serial.map(event => event.text)).toEqual(["Reading", "Reading", "Reading"]);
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
