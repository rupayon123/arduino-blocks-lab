import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createBehavioralCapabilityReport, type SimulationSnapshot } from "./simulation";
import { SimulationRuntimeDiagnosticsView } from "./CircuitStudioPanel";
import { diagnosticsFromSimulationSnapshot, simulationSeedFromKey } from "./useSimulationRuntime";
import type { CompiledFirmwareRuntimeDiagnostics } from "./useCompiledFirmwareRuntime";

function snapshot(): SimulationSnapshot {
  return {
    lifecycle: "paused",
    running: false,
    virtualTimeUs: 1_250_000,
    speed: 1,
    pins: { "13": "HIGH" },
    pinOutputs: { "13": "HIGH" },
    components: {},
    serial: [],
    pendingInputs: [],
    stepIndex: 2,
    delayRemainingMs: 0,
    warnings: [],
    trace: {
      seed: 9,
      digest: "a1b2c3d4",
      eventCount: 4,
      truncated: false
    },
    capabilities: createBehavioralCapabilityReport("worker")
  };
}

describe("simulation runtime integration", () => {
  it("derives a stable project seed without wall-clock or random input", () => {
    expect(simulationSeedFromKey("blink-project")).toBe(simulationSeedFromKey("blink-project"));
    expect(simulationSeedFromKey("blink-project")).not.toBe(simulationSeedFromKey("button-project"));
  });

  it("maps worker snapshots to visible diagnostics", () => {
    const diagnostics = diagnosticsFromSimulationSnapshot(snapshot());

    expect(diagnostics).toMatchObject({
      status: "paused",
      isolation: "worker",
      backend: "behavioral-ir-v1",
      virtualTimeUs: 1_250_000,
      traceDigest: "a1b2c3d4"
    });

    const html = renderToStaticMarkup(<SimulationRuntimeDiagnosticsView diagnostics={diagnostics} />);
    expect(html).toContain("Behavioral IR");
    expect(html).toContain("Worker");
    expect(html).toContain("1.25 s");
    expect(html).toContain("Compiled firmware");
    expect(html).toContain("Unsupported");
    expect(html).toContain("a1b2c3d4");
  });

  it("makes main-thread fallback reasons visible", () => {
    const diagnostics = diagnosticsFromSimulationSnapshot(
      { ...snapshot(), capabilities: createBehavioralCapabilityReport("main-thread") },
      "Worker script blocked"
    );
    const html = renderToStaticMarkup(<SimulationRuntimeDiagnosticsView diagnostics={diagnostics} />);

    expect(html).toContain("Main thread");
    expect(html).toContain("Worker fallback: Worker script blocked");
  });

  it("labels compiled AVR diagnostics separately from the quick preview", () => {
    const diagnostics: CompiledFirmwareRuntimeDiagnostics = {
      status: "paused",
      backend: "avr8js-uno-v1",
      isolation: "worker",
      virtualTimeUs: 2_000_000,
      artifactHash: "abcdef0123456789",
      artifactOrigin: "cache"
    };
    const html = renderToStaticMarkup(<SimulationRuntimeDiagnosticsView diagnostics={diagnostics} />);

    expect(html).toContain("Compiled AVR");
    expect(html).toContain("Worker");
    expect(html).toContain("2 s");
    expect(html).toContain("Cached exact HEX");
    expect(html).not.toContain("Behavioral IR");
  });
});
