// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { ProjectDocument } from "@abl/block-schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPILER_CONTRACT_VERSION,
  CompileFault,
  sha256Text,
  type FirmwareArtifact,
  type LocalAgentCompilerCapabilities
} from "./compilerAdapter";
import {
  createFirmwareArtifactCache,
  type FirmwareArtifactCache,
  type FirmwareArtifactCacheStorage
} from "./firmwareArtifactCache";
import type { FirmwareSimulationClient } from "./firmwareSimulation";
import type { AppLifecycleGateway } from "./platform/contracts";
import { resolvePinnedCompilerTarget, useCompiledFirmwareRuntime } from "./useCompiledFirmwareRuntime";

const capabilities: LocalAgentCompilerCapabilities = {
  contractVersion: "1.0.0",
  targets: [
    {
      fqbn: "arduino:avr:uno",
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      libraries: [
        { name: "Servo", version: "1.3.0" },
        { name: "Adafruit NeoPixel", version: "1.15.5" }
      ]
    }
  ]
};

describe("compiled firmware runtime integration", () => {
  it("copies exact installed library pins and toolchain identity", () => {
    expect(resolvePinnedCompilerTarget(capabilities, "arduino:avr:uno", [{ name: "servo", version: "1.3.0" }])).toEqual({
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
      libraries: [{ name: "Servo", version: "1.3.0" }]
    });
  });

  it("accepts an empty pinned library set for Blink", () => {
    expect(resolvePinnedCompilerTarget(capabilities, "arduino:avr:uno", [])).toEqual({
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
      libraries: []
    });
  });

  it("fails explicitly when target or exact library pins are unavailable", () => {
    expect(() => resolvePinnedCompilerTarget(capabilities, "arduino:avr:nano", [])).toThrow(
      "not available for arduino:avr:nano"
    );
    expect(() => resolvePinnedCompilerTarget(capabilities, "arduino:avr:uno", [{ name: "Missing", version: "1.0.0" }])).toThrow(
      "Missing@1.0.0 is not installed"
    );
    try {
      resolvePinnedCompilerTarget(capabilities, "arduino:avr:uno", [{ name: "Missing", version: "1.0.0" }]);
    } catch (error) {
      expect(error).toBeInstanceOf(CompileFault);
      expect(error).toMatchObject({ code: "unsupported-library", retriable: false });
    }
    expect(() =>
      resolvePinnedCompilerTarget(capabilities, "arduino:avr:uno", [{ name: "Servo", version: "1.2.2" }])
    ).toThrow("Servo needs 1.2.2, but 1.3.0 is installed");
  });

  it("restores cached exact firmware on activation without contacting the local compiler", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const source = "void setup() {}\nvoid loop() {}\n";
    const artifact = await cachedArtifact(source);
    const restore = vi.fn(async () => artifact);
    const store = vi.fn(async () => true);
    const cache: FirmwareArtifactCache = { restore, store, remove: vi.fn(async () => undefined) };
    const describeCompiler = vi.fn(async () => {
      throw new Error("offline compiler must not be contacted");
    });
    const analogInputs: Array<[number, string, number]> = [];
    const digitalInputs: Array<[number, string, boolean]> = [];
    const ultrasonicInputs: Array<[string, number]> = [];
    const dhtInputs: Array<[string, { humidity?: number; temperatureC?: number }]> = [];
    const reset = vi.fn(async () => firmwareSnapshot());
    const client = firmwareClient({ analogInputs, digitalInputs, ultrasonicInputs, dhtInputs, reset });
    const createClient = vi.fn(async () => client);
    let runtime: ReturnType<typeof useCompiledFirmwareRuntime> | undefined;

    function Harness() {
      const value = useCompiledFirmwareRuntime({
        project: runtimeProject,
        source,
        fqbn,
        libraries: [],
        runtimeKey: "offline-reload",
        initialInputs: [
          { pin: "A0", value: 512 },
          { pin: "2", value: "HIGH" },
          {
            pin: "7",
            target: { kind: "component", componentId: "distance-sensor", key: "targetDistanceCm" },
            value: 42
          },
          {
            pin: "4",
            target: { kind: "component", componentId: "weather-sensor", key: "temperatureC" },
            value: 22
          },
          {
            pin: "4",
            target: { kind: "component", componentId: "weather-sensor", key: "humidity" },
            value: 45
          }
        ],
        active: true,
        speed: 1,
        lifecycle,
        onPersistSnapshot: vi.fn(),
        artifactCache: cache,
        describeCompiler,
        createClient
      });
      useEffect(() => {
        runtime = value;
      }, [value]);
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(Harness)));
    await waitForAct(() => expect(runtime?.diagnostics.status).toBe("ready"));

    expect(restore).toHaveBeenCalledWith({ source, fqbn, libraries: [] });
    expect(describeCompiler).not.toHaveBeenCalled();
    expect(createClient).toHaveBeenCalledWith({
      project: { ...runtimeProject, generatedSketch: source, simulationState: undefined },
      artifact
    });
    expect(analogInputs).toEqual([[0, "A0", 512]]);
    expect(digitalInputs).toEqual([[0, "2", true]]);
    expect(ultrasonicInputs).toEqual([["distance-sensor", 42]]);
    expect(dhtInputs).toEqual([
      ["weather-sensor", { temperatureC: 22 }],
      ["weather-sensor", { humidity: 45 }]
    ]);
    expect(runtime?.artifact).toEqual(artifact);
    expect(runtime?.diagnostics.artifactOrigin).toBe("cache");

    const setDistance = client.setUltrasonicDistance.bind(client);
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const second = new Promise<void>((resolve) => { releaseSecond = resolve; });
    client.setUltrasonicDistance = async (componentId, distanceCm) => {
      const result = await setDistance(componentId, distanceCm);
      await (distanceCm === 200 ? first : distanceCm === 201 ? second : undefined);
      return {
        ...result,
        componentState: { ...result.componentState, [componentId]: { targetDistanceCm: distanceCm } }
      };
    };
    const input = { kind: "component", componentId: "distance-sensor", key: "targetDistanceCm" } as const;

    act(() => runtime?.setInput(input, 200));
    act(() => runtime?.setInput(input, 201));
    expect(runtime?.readPendingNumericInput(input)).toBe(201);
    await waitForAct(() => expect(ultrasonicInputs).toContainEqual(["distance-sensor", 200]));

    await act(async () => releaseFirst());
    await waitForAct(() => expect(runtime?.runtimeSnapshot?.componentState["distance-sensor"]?.targetDistanceCm).toBe(200));
    expect(runtime?.readPendingNumericInput(input)).toBe(201);

    await act(async () => releaseSecond());
    await waitForAct(() => expect(runtime?.runtimeSnapshot?.componentState["distance-sensor"]?.targetDistanceCm).toBe(201));
    expect(runtime?.readPendingNumericInput(input)).toBeUndefined();
    act(() => runtime?.setInput({ kind: "component", componentId: "weather-sensor", key: "temperatureC" }, 30));
    await waitForAct(() => expect(dhtInputs).toContainEqual(["weather-sensor", { temperatureC: 30 }]));

    act(() => runtime?.reset());
    await waitForAct(() => expect(reset).toHaveBeenCalledTimes(1));
    await waitForAct(() => expect(analogInputs).toHaveLength(2));
    expect(digitalInputs).toHaveLength(2);
    expect(ultrasonicInputs.at(-1)).toEqual(["distance-sensor", 42]);
    expect(dhtInputs.slice(-2)).toEqual([
      ["weather-sensor", { temperatureC: 22 }],
      ["weather-sensor", { humidity: 45 }]
    ]);

    await act(async () => root.unmount());
  });

  it("checks the cache before discovery and stores a successful exact compile", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const source = "void setup() {}\nvoid loop() { delay(10); }\n";
    const compiled = await cachedArtifact(source);
    let emittedArtifact: FirmwareArtifact | undefined;
    const restore = vi.fn(async () => null);
    const cache: FirmwareArtifactCache = {
      restore,
      store: vi.fn(async () => true),
      remove: vi.fn(async () => undefined)
    };
    const adapter = {
      provider: { id: "test", kind: "local-agent" as const, displayName: "Test" },
      compile: vi.fn(async (request) => {
        emittedArtifact = { ...compiled, requestId: request.requestId };
        return emittedArtifact;
      })
    };
    const createClient = vi.fn(async () => firmwareClient());
    let prepare: (() => Promise<void>) | undefined;
    let status = "idle";
    let artifactOrigin: "cache" | "compiler" | undefined;

    function Harness() {
      const runtime = useCompiledFirmwareRuntime({
        project: runtimeProject,
        source,
        fqbn,
        libraries: [],
        runtimeKey: "compile-and-cache",
        active: false,
        speed: 1,
        lifecycle,
        onPersistSnapshot: vi.fn(),
        artifactCache: cache,
        compilerAdapter: adapter,
        describeCompiler: vi.fn(async () => capabilities),
        createClient
      });
      useEffect(() => {
        prepare = runtime.prepare;
        status = runtime.diagnostics.status;
        artifactOrigin = runtime.diagnostics.artifactOrigin;
      }, [runtime]);
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(Harness)));
    await act(async () => prepare?.());
    await waitForAct(() => expect(status).toBe("ready"));

    expect(restore.mock.invocationCallOrder[0]).toBeLessThan(adapter.compile.mock.invocationCallOrder[0]!);
    expect(cache.store).toHaveBeenCalledWith(
      { source, fqbn, libraries: [], toolchainProfile: compiled.manifest.toolchainProfile },
      emittedArtifact
    );
    expect(artifactOrigin).toBe("compiler");
    await act(async () => root.unmount());
  });

  it("remounts from persisted firmware while both compiler discovery and compilation are offline", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const source = "void setup() {}\nvoid loop() { delay(25); }\n";
    const records = new Map<string, unknown>();
    const storage: FirmwareArtifactCacheStorage = {
      get: async (key) => records.get(key),
      set: async (key, value) => {
        records.set(key, value);
      },
      delete: async (key) => {
        records.delete(key);
      },
      entries: async () => [...records].map(([key, value]) => ({ key, value }))
    };
    const cache = createFirmwareArtifactCache(storage);
    const baseArtifact = await cachedArtifact(source);
    const compile = vi.fn(async (request: { requestId: string }) => ({ ...baseArtifact, requestId: request.requestId }));
    const adapter = {
      provider: { id: "online", kind: "local-agent" as const, displayName: "Online compiler" },
      compile
    };
    let firstRuntime: ReturnType<typeof useCompiledFirmwareRuntime> | undefined;

    function FirstMount() {
      const runtime = useCompiledFirmwareRuntime({
        project: runtimeProject,
        source,
        fqbn,
        libraries: [],
        runtimeKey: "persist-then-reload",
        active: false,
        speed: 1,
        lifecycle,
        onPersistSnapshot: vi.fn(),
        artifactCache: cache,
        compilerAdapter: adapter,
        describeCompiler: vi.fn(async () => capabilities),
        createClient: vi.fn(async () => firmwareClient())
      });
      useEffect(() => {
        firstRuntime = runtime;
      }, [runtime]);
      return null;
    }

    const firstContainer = document.createElement("div");
    const firstRoot = createRoot(firstContainer);
    await act(async () => firstRoot.render(createElement(FirstMount)));
    await act(async () => firstRuntime?.prepare());
    await waitForAct(() => expect(firstRuntime?.diagnostics.status).toBe("ready"));
    expect(records.size).toBe(1);
    await act(async () => firstRoot.unmount());

    const describeOffline = vi.fn(async () => {
      throw new Error("local agent is offline");
    });
    const compileOffline = vi.fn(async () => {
      throw new Error("compiler is offline");
    });
    let restoredRuntime: ReturnType<typeof useCompiledFirmwareRuntime> | undefined;

    function ReloadedMount() {
      const runtime = useCompiledFirmwareRuntime({
        project: runtimeProject,
        source,
        fqbn,
        libraries: [],
        runtimeKey: "persist-then-reload",
        active: true,
        speed: 1,
        lifecycle,
        onPersistSnapshot: vi.fn(),
        artifactCache: cache,
        compilerAdapter: {
          provider: { id: "offline", kind: "local-agent", displayName: "Offline compiler" },
          compile: compileOffline
        },
        describeCompiler: describeOffline,
        createClient: vi.fn(async () => firmwareClient())
      });
      useEffect(() => {
        restoredRuntime = runtime;
      }, [runtime]);
      return null;
    }

    const reloadedContainer = document.createElement("div");
    const reloadedRoot = createRoot(reloadedContainer);
    await act(async () => reloadedRoot.render(createElement(ReloadedMount)));
    await waitForAct(() => expect(restoredRuntime?.diagnostics.status).toBe("ready"));

    expect(restoredRuntime?.diagnostics.artifactOrigin).toBe("cache");
    expect(describeOffline).not.toHaveBeenCalled();
    expect(compileOffline).not.toHaveBeenCalled();
    await act(async () => reloadedRoot.unmount());
  });

  it("creates artifact-bound execution proof only after a successful Step advance", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const source = "void setup() {}\nvoid loop() { delay(10); }\n";
    const artifact = await cachedArtifact(source);
    let advanceTimeUs = 0;
    const pause = vi.fn(async () => firmwareSnapshot());
    const client = {
      ...firmwareClient(),
      pause,
      advanceMicroseconds: vi.fn(async () => ({
        ...firmwareSnapshot(),
        virtualTimeUs: advanceTimeUs,
        cycles: advanceTimeUs * 16
      }))
    } as unknown as FirmwareSimulationClient;
    let runtime: ReturnType<typeof useCompiledFirmwareRuntime> | undefined;

    function Harness({ runtimeKey = "proof-step", sketch = source }: { runtimeKey?: string; sketch?: string }) {
      const value = useCompiledFirmwareRuntime({
        project: runtimeProject,
        source: sketch,
        fqbn,
        libraries: [],
        runtimeKey,
        active: true,
        speed: 1,
        lifecycle,
        onPersistSnapshot: vi.fn(),
        artifactCache: {
          restore: vi.fn(async (lookup) => lookup.source === source ? artifact : null),
          store: vi.fn(async () => true),
          remove: vi.fn(async () => undefined)
        },
        createClient: vi.fn(async () => client)
      });
      useEffect(() => {
        runtime = value;
      }, [value]);
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(Harness)));
    await waitForAct(() => expect(runtime?.diagnostics.status).toBe("ready"));
    expect(runtime?.executionProof).toBeNull();

    act(() => runtime?.step());
    await waitForAct(() => expect(pause).toHaveBeenCalledTimes(1));
    expect(client.advanceMicroseconds).toHaveBeenNthCalledWith(1, 1_000);
    expect(runtime?.executionProof).toBeNull();

    advanceTimeUs = 1_000;
    act(() => {
      runtime?.step(100_001);
      runtime?.step(0);
      runtime?.step(10);
    });
    await waitForAct(() => expect(runtime?.executionProof?.virtualTimeUs).toBe(1_000));
    expect(client.advanceMicroseconds).toHaveBeenCalledTimes(2);
    expect(client.advanceMicroseconds).toHaveBeenNthCalledWith(2, 10);
    expect(runtime?.executionProof).toMatchObject({
      artifactHash: await sha256Text(artifact.intelHex),
      artifactRequestId: artifact.requestId,
      sourceHash: artifact.manifest.sourceHash,
      fqbn,
      runtimeKey: "proof-step"
    });

    await act(async () => {
      await runtime?.pause();
    });
    expect(runtime?.executionProof?.virtualTimeUs).toBe(1_000);
    act(() => runtime?.reset());
    await waitForAct(() => expect(runtime?.diagnostics.virtualTimeUs).toBe(0));
    act(() => runtime?.setInput("2", true));
    await waitForAct(() => expect(runtime?.executionProof?.virtualTimeUs).toBe(1_000));

    await act(async () => root.render(createElement(Harness, { runtimeKey: "proof-step", sketch: `${source}\n// changed` })));
    await waitForAct(() => expect(runtime?.executionProof).toBeNull());

    await act(async () => root.render(createElement(Harness, { runtimeKey: "proof-step", sketch: source })));
    await waitForAct(() => expect(runtime?.diagnostics.status).toBe("ready"));
    act(() => runtime?.step());
    await waitForAct(() => expect(runtime?.executionProof?.runtimeKey).toBe("proof-step"));

    await act(async () => root.render(createElement(Harness, { runtimeKey: "proof-step-next", sketch: source })));
    await waitForAct(() => expect(runtime?.diagnostics.status).toBe("ready"));
    expect(runtime?.executionProof).toBeNull();
    await act(async () => root.unmount());
  });

  it("creates execution proof from a Run tick but never from initialization", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const source = "void setup() {}\nvoid loop() {}\n";
    const artifact = await cachedArtifact(source);
    const client = {
      ...firmwareClient(),
      run: vi.fn(async () => ({ ...firmwareSnapshot(), running: true })),
      advanceMicroseconds: vi.fn(async () => ({ ...firmwareSnapshot(), virtualTimeUs: 50_000, cycles: 800_000 }))
    } as unknown as FirmwareSimulationClient;
    let runtime: ReturnType<typeof useCompiledFirmwareRuntime> | undefined;

    function Harness() {
      const value = useCompiledFirmwareRuntime({
        project: runtimeProject,
        source,
        fqbn,
        libraries: [],
        runtimeKey: "proof-run",
        active: true,
        speed: 1,
        lifecycle,
        onPersistSnapshot: vi.fn(),
        artifactCache: {
          restore: vi.fn(async () => artifact),
          store: vi.fn(async () => true),
          remove: vi.fn(async () => undefined)
        },
        createClient: vi.fn(async () => client)
      });
      useEffect(() => {
        runtime = value;
      }, [value]);
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(Harness)));
    await waitForAct(() => expect(runtime?.diagnostics.status).toBe("ready"));
    expect(runtime?.executionProof).toBeNull();
    act(() => runtime?.run());
    await waitForAct(() => expect(runtime?.executionProof?.virtualTimeUs).toBe(50_000));
    await act(async () => {
      await runtime?.pause();
    });
    await act(async () => root.unmount());
  });

  it("discards failed runs and restarts from the firmware cache with fresh proof", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const source = "void setup() {}\nvoid loop() {}\n";
    const artifact = await cachedArtifact(source);
    let shouldFail = false;
    const advancingClient = () => ({
      ...firmwareClient(),
      advanceMicroseconds: vi.fn(async () => {
        if (shouldFail) throw new Error("AVR advance failed");
        return { ...firmwareSnapshot(), virtualTimeUs: 1_000, cycles: 16_000 };
      })
    } as unknown as FirmwareSimulationClient);
    const failedClient = advancingClient();
    let onFatal: ((error: Error) => void) | undefined;
    const restartedClient = {
      ...firmwareClient(),
      onFatalError: vi.fn((listener: (error: Error) => void) => {
        onFatal = listener;
        return () => { onFatal = undefined; };
      })
    } as unknown as FirmwareSimulationClient;
    const createClient = vi.fn(async () => failedClient)
      .mockResolvedValueOnce(advancingClient())
      .mockResolvedValueOnce(failedClient)
      .mockResolvedValueOnce(restartedClient);
    const onError = vi.fn();
    const describeCompiler = vi.fn<typeof import("./compilerAdapter").describeLocalAgentCompiler>();
    let runtime: ReturnType<typeof useCompiledFirmwareRuntime> | undefined;

    function Harness() {
      const value = useCompiledFirmwareRuntime({
        project: runtimeProject,
        source,
        fqbn,
        libraries: [],
        runtimeKey: "proof-error",
        active: true,
        speed: 1,
        lifecycle,
        onPersistSnapshot: vi.fn(),
        onError,
        describeCompiler,
        artifactCache: {
          restore: vi.fn(async () => artifact),
          store: vi.fn(async () => true),
          remove: vi.fn(async () => undefined)
        },
        createClient
      });
      useEffect(() => {
        runtime = value;
      }, [value]);
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(createElement(Harness)));
    await waitForAct(() => expect(runtime?.diagnostics.status).toBe("ready"));
    act(() => runtime?.step());
    await waitForAct(() => expect(runtime?.executionProof).not.toBeNull());

    await act(async () => runtime?.prepare());
    await waitForAct(() => expect(runtime?.diagnostics.status).toBe("ready"));
    expect(runtime?.executionProof).toBeNull();

    act(() => runtime?.step());
    await waitForAct(() => expect(runtime?.executionProof).not.toBeNull());
    shouldFail = true;
    act(() => runtime?.step());
    await waitForAct(() => expect(runtime?.diagnostics.status).toBe("error"));
    expect(runtime?.diagnostics).toEqual({
      status: "error", runtimeInterrupted: true, virtualTimeUs: 0, error: "AVR advance failed"
    });
    expect(runtime?.artifact).toBeNull();
    expect(runtime?.runtimeSnapshot).toBeNull();
    expect(runtime?.executionProof).toBeNull();
    expect(failedClient.dispose).toHaveBeenCalledOnce();

    await act(async () => runtime?.prepare());
    expect(runtime?.diagnostics).toMatchObject({ status: "ready", artifactOrigin: "cache" });
    expect(runtime?.artifact).toBe(artifact);
    expect(runtime?.executionProof).toBeNull();
    expect(describeCompiler).not.toHaveBeenCalled();
    expect(onFatal).toBeTypeOf("function");
    act(() => onFatal?.(new Error("Idle AVR worker stopped")));
    expect(runtime?.diagnostics).toMatchObject({ status: "error", runtimeInterrupted: true, error: "Idle AVR worker stopped" });
    expect(runtime?.runtimeSnapshot).toBeNull();
    expect(restartedClient.dispose).toHaveBeenCalledOnce();
    expect(onFatal).toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });
});

const fqbn = "arduino:avr:uno";
const runtimeProject: ProjectDocument = {
  schemaVersion: "2.0.0",
  name: "Cached runtime",
  boardId: "arduino-uno",
  components: [],
  connections: [],
  program: []
};
const lifecycle: AppLifecycleGateway = {
  currentState: () => "active",
  onChange: () => () => undefined
};

async function cachedArtifact(source: string): Promise<FirmwareArtifact> {
  return {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId: "cached-runtime",
    format: "intel-hex",
    intelHex: ":020000000C945E\n:00000001FF\n",
    diagnostics: [],
    manifest: {
      sourceHash: await sha256Text(source),
      fqbn,
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: {}
    }
  };
}

function firmwareSnapshot() {
  return {
    pinValues: {},
    componentState: {},
    serialLog: [],
    running: false,
    stepIndex: 0,
    delayRemainingMs: 0,
    warnings: [],
    cycles: 0,
    virtualTimeUs: 0,
    pinModes: {},
    serialEvents: [],
    pinTransitions: [],
    partialSerialLine: "",
    droppedEvents: 0,
    capabilities: {
      protocolVersion: 1 as const,
      backend: "avr8js-uno-v1" as const,
      boardId: "arduino-uno" as const,
      fqbn: "arduino:avr:uno" as const,
      mcu: "atmega328p" as const,
      clockHz: 16_000_000,
      isolation: "main-thread" as const,
      deterministic: true as const,
      virtualTimeUnit: "microsecond" as const,
      maximumAdvanceUs: 100_000,
      supports: {
        compiledIntelHex: true as const,
        runPauseReset: true as const,
        scheduledDigitalInputs: true as const,
        scheduledAnalogInputs: true as const,
        timestampedSketchSerial: true as const,
        pinSnapshots: true as const,
        componentOutputMapping: "gpio-and-adc" as const
      },
      fidelity: {
        cpu: "instruction-level" as const,
        digitalIo: "peripheral-model" as const,
        analogInput: "adc-model" as const,
        serial: "usart0-model" as const,
        componentModels: "selected-protocol-models" as const,
        electricalPhysics: "unsupported" as const
      },
      limitations: []
    }
  };
}

function firmwareClient(
  options: {
    analogInputs?: Array<[number, string, number]>;
    digitalInputs?: Array<[number, string, boolean]>;
    ultrasonicInputs?: Array<[string, number]>;
    dhtInputs?: Array<[string, { humidity?: number; temperatureC?: number }]>;
    reset?: () => Promise<ReturnType<typeof firmwareSnapshot>>;
  } = {}
) {
  const snapshot = firmwareSnapshot();
  return {
    isolation: "main-thread",
    workerFallbackReason: undefined,
    scheduleAnalogInput: async (atUs: number, pin: string, value: number) => {
      options.analogInputs?.push([atUs, pin, value]);
      return snapshot;
    },
    scheduleDigitalInput: async (atUs: number, pin: string, value: boolean) => {
      options.digitalInputs?.push([atUs, pin, value]);
      return snapshot;
    },
    setUltrasonicDistance: async (componentId: string, distanceCm: number) => {
      options.ultrasonicInputs?.push([componentId, distanceCm]);
      return snapshot;
    },
    setDhtReading: async (componentId: string, reading: { humidity?: number; temperatureC?: number }) => {
      options.dhtInputs?.push([componentId, reading]);
      return snapshot;
    },
    getSnapshot: async () => snapshot,
    run: async () => ({ ...snapshot, running: true }),
    pause: async () => snapshot,
    advanceMicroseconds: async () => snapshot,
    reset: options.reset ?? (async () => snapshot),
    onFatalError: () => () => undefined,
    dispose: vi.fn(async () => undefined)
  } as unknown as FirmwareSimulationClient;
}

async function waitForAct(assertion: () => void, attempts = 100) {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
