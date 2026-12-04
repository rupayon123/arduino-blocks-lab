import { useCallback, useEffect, useRef, useState } from "react";
import type { PinValue, ProjectDocument } from "@abl/block-schema";
import {
  CompileFault,
  compileFirmware,
  createCompileRequest,
  createLocalAgentCompilerAdapter,
  describeLocalAgentCompiler,
  sha256Text,
  type CompileProgress,
  type CompileFaultCode,
  type CompilerAdapter,
  type CompilerLibrary,
  type FirmwareArtifact,
  type LocalAgentCompilerCapabilities
} from "./compilerAdapter";
import {
  MAX_FIRMWARE_SIMULATION_ADVANCE_US,
  createFirmwareSimulationClient,
  type FirmwareCircuitRuntimeSnapshot,
  type FirmwareEdgeCondition,
  type FirmwareAdcCondition,
  type FirmwareSimulationCapabilityReport,
  type FirmwareSimulationClient
} from "./firmwareSimulation";
import { DEFAULT_FIRMWARE_STEP_US, type FirmwareDividerAdjustment } from "./firmwareSimulation/protocol";
import type { AppLifecycleGateway } from "./platform/contracts";
import type { RuntimeBoardInputTarget, RuntimeBoardInputValue } from "./boardInputs";
import {
  defaultFirmwareArtifactCache,
  type FirmwareArtifactCache,
  type FirmwareArtifactCacheLookup
} from "./firmwareArtifactCache";

const TICK_INTERVAL_MS = 50;

export type CompiledFirmwareRuntimeStatus =
  | "idle"
  | "discovering"
  | "compiling"
  | "ready"
  | "running"
  | "paused"
  | "error";

export type CompiledFirmwareRuntimeDiagnostics = {
  status: CompiledFirmwareRuntimeStatus;
  backend?: "avr8js-uno-v1";
  isolation?: "worker" | "main-thread";
  capabilities?: FirmwareSimulationCapabilityReport;
  virtualTimeUs: number;
  artifactHash?: string;
  artifactOrigin?: "cache" | "compiler";
  sourceHash?: string;
  progress?: CompileProgress;
  fallbackReason?: string;
  error?: string;
  runtimeInterrupted?: boolean;
};

export type CompiledFirmwareExecutionProof = {
  artifactHash: string;
  artifactRequestId: string;
  sourceHash: string;
  fqbn: string;
  runtimeKey: string;
  virtualTimeUs: number;
};

type CreateFirmwareClient = typeof createFirmwareSimulationClient;
type DescribeCompiler = typeof describeLocalAgentCompiler;

type Options = {
  project: ProjectDocument;
  source: string;
  fqbn: string;
  libraries: readonly CompilerLibrary[];
  toolchainProfile?: string;
  runtimeKey: string;
  initialInputs?: readonly RuntimeBoardInputValue[];
  active: boolean;
  speed: number;
  lifecycle: AppLifecycleGateway;
  onPersistSnapshot: (snapshot: FirmwareCircuitRuntimeSnapshot) => void;
  onError?: (message: string, code?: CompileFaultCode) => void;
  compilerAdapter?: CompilerAdapter;
  describeCompiler?: DescribeCompiler;
  createClient?: CreateFirmwareClient;
  artifactCache?: FirmwareArtifactCache;
};

export function resolvePinnedCompilerTarget(
  capabilities: LocalAgentCompilerCapabilities,
  fqbn: string,
  requiredLibraries: readonly CompilerLibrary[]
): { toolchainProfile: string; libraries: CompilerLibrary[] } {
  const target = capabilities.targets.find((candidate) => candidate.fqbn === fqbn);
  if (!target) {
    throw new CompileFault("unsupported-target", `Compiled firmware simulation is not available for ${fqbn}.`);
  }

  const installed = new Map(target.libraries.map((library) => [library.name.trim().toLocaleLowerCase(), library]));
  const libraries = requiredLibraries.map((requirement) => {
    const library = installed.get(requirement.name.trim().toLocaleLowerCase());
    if (!library) {
      throw new CompileFault(
        "unsupported-library",
        `${requirement.name}@${requirement.version} is not installed. Install the exact catalog version from Connect & upload, then try firmware simulation again.`
      );
    }
    if (library.version !== requirement.version) {
      throw new CompileFault(
        "unsupported-library",
        `${requirement.name} needs ${requirement.version}, but ${library.version} is installed. Install the exact catalog version, then try firmware simulation again.`
      );
    }
    return { name: library.name, version: library.version };
  });
  return { toolchainProfile: target.toolchainProfile, libraries };
}

function requestId() {
  const suffix = globalThis.crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `firmware-${suffix}`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function digitalValue(value: PinValue) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return ["1", "true", "high", "on", "pressed"].includes(value.trim().toLocaleLowerCase());
}

async function applyFirmwareInputs(
  client: FirmwareSimulationClient,
  inputs: readonly RuntimeBoardInputValue[],
  atUs: number,
  reset = false
) {
  let snapshot: FirmwareCircuitRuntimeSnapshot | undefined;
  for (const input of inputs) {
    if (input.target) {
      snapshot = await applyFirmwareComponentInput(client, input.target, reset ? input.resetValue ?? input.value : input.value);
      continue;
    }
    const normalizedPin = input.pin.trim().toUpperCase();
    snapshot = /^A[0-5]$/u.test(normalizedPin) && typeof input.value === "number"
      ? await client.scheduleAnalogInput(atUs, normalizedPin, input.value)
      : await client.scheduleDigitalInput(atUs, normalizedPin, digitalValue(input.value));
  }
  return snapshot ?? client.getSnapshot();
}

function ultrasonicDistance(value: PinValue): number {
  const distanceCm = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(distanceCm)) {
    throw new RangeError("HC-SR04 distance must be a finite number");
  }
  return distanceCm;
}

function finiteComponentNumber(label: string, value: PinValue): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) throw new RangeError(`${label} must be a finite number`);
  return parsed;
}

function applyFirmwareComponentInput(
  client: FirmwareSimulationClient,
  target: Exclude<RuntimeBoardInputTarget, string>,
  value: PinValue
): Promise<FirmwareCircuitRuntimeSnapshot> {
  if (target.key.trim().toLowerCase() === "targetdistancecm") {
    return client.setUltrasonicDistance(target.componentId, ultrasonicDistance(value));
  }
  if (target.key.trim().toLowerCase() === "echoenabled") {
    if (typeof value !== "boolean") throw new RangeError("HC-SR04 echo setting must be boolean");
    return client.setUltrasonicEcho(target.componentId, value);
  }
  if (target.key.trim().toLowerCase() === "skipnextecho") {
    if (typeof value !== "boolean") throw new RangeError("Skip next echo setting must be boolean");
    return client.setUltrasonicSkipNextEcho(target.componentId, value);
  }
  if (target.key.trim().toLowerCase() === "temperaturec") {
    return client.setDhtReading(target.componentId, {
      temperatureC: finiteComponentNumber("DHT temperature", value)
    });
  }
  if (target.key.trim().toLowerCase() === "humidity") {
    return client.setDhtReading(target.componentId, {
      humidity: finiteComponentNumber("DHT humidity", value)
    });
  }
  if (target.key.trim().toLowerCase() === "corruptnextdhtchecksum") {
    if (typeof value !== "boolean") throw new RangeError("DHT checksum fault setting must be boolean");
    return client.setDhtChecksumFault(target.componentId, value);
  }
  return Promise.reject(new Error(`Unsupported compiled component input: ${target.key}`));
}

function inputKey(target: RuntimeBoardInputTarget): string {
  return typeof target === "string"
    ? target.trim().toUpperCase()
    : JSON.stringify([target.componentId, target.key.trim().toLowerCase()]);
}

export function useCompiledFirmwareRuntime({
  project,
  source,
  fqbn,
  libraries,
  toolchainProfile,
  runtimeKey,
  initialInputs = [],
  active,
  speed,
  lifecycle,
  onPersistSnapshot,
  onError,
  compilerAdapter,
  describeCompiler = describeLocalAgentCompiler,
  createClient = createFirmwareSimulationClient,
  artifactCache = defaultFirmwareArtifactCache
}: Options) {
  const [artifact, setArtifact] = useState<FirmwareArtifact | null>(null);
  const [runtimeSnapshot, setRuntimeSnapshot] = useState<FirmwareCircuitRuntimeSnapshot | null>(null);
  const [pendingNumericInputs, setPendingNumericInputs] = useState<ReadonlyMap<string, { value: number }>>(() => new Map());
  const [executionProof, setExecutionProof] = useState<CompiledFirmwareExecutionProof | null>(null);
  const [diagnostics, setDiagnostics] = useState<CompiledFirmwareRuntimeDiagnostics>({
    status: "idle",
    virtualTimeUs: 0
  });
  const clientRef = useRef<FirmwareSimulationClient | null>(null);
  const unsubscribeFatalRef = useRef<(() => void) | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  const runIntentRef = useRef(false);
  const runIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commandTailRef = useRef<Promise<void>>(Promise.resolve());
  const projectRef = useRef(project);
  const snapshotRef = useRef<FirmwareCircuitRuntimeSnapshot | null>(null);
  const speedRef = useRef(speed);
  const persistRef = useRef(onPersistSnapshot);
  const errorRef = useRef(onError);
  const initialInputsRef = useRef(initialInputs);
  const ticksSincePersistRef = useRef(0);
  const adapterRef = useRef(compilerAdapter ?? createLocalAgentCompilerAdapter());
  const artifactCacheRef = useRef(artifactCache);
  const cacheRestoreKeyRef = useRef<string | null>(null);
  const executionIdentityRef = useRef<Omit<CompiledFirmwareExecutionProof, "virtualTimeUs"> | null>(null);

  projectRef.current = project;
  speedRef.current = speed;
  persistRef.current = onPersistSnapshot;
  errorRef.current = onError;
  initialInputsRef.current = initialInputs;
  if (compilerAdapter) adapterRef.current = compilerAdapter;
  artifactCacheRef.current = artifactCache;

  const clearTimer = useCallback(() => {
    if (timerRef.current === null) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const stopRuntime = useCallback(() => {
    generationRef.current += 1;
    runIntentRef.current = false;
    clearTimer();
    abortRef.current?.abort();
    abortRef.current = null;
    const client = clientRef.current;
    clientRef.current = null;
    unsubscribeFatalRef.current?.();
    unsubscribeFatalRef.current = null;
    commandTailRef.current = Promise.resolve();
    if (client) void client.dispose().catch(() => undefined);
  }, [clearTimer]);

  const clearActiveRuntime = useCallback(() => {
    stopRuntime();
    setArtifact(null);
    setRuntimeSnapshot(null);
    setPendingNumericInputs(new Map());
    setExecutionProof(null);
    executionIdentityRef.current = null;
    snapshotRef.current = null;
    ticksSincePersistRef.current = 0;
  }, [stopRuntime]);

  const commitSnapshot = useCallback((snapshot: FirmwareCircuitRuntimeSnapshot, persist = true) => {
    snapshotRef.current = snapshot;
    setRuntimeSnapshot(snapshot);
    setDiagnostics((current) => ({
      ...current,
      status: snapshot.running ? "running" : current.status === "ready" ? "ready" : "paused",
      backend: "avr8js-uno-v1",
      isolation: snapshot.capabilities.isolation,
      capabilities: snapshot.capabilities,
      virtualTimeUs: snapshot.virtualTimeUs,
      fallbackReason: clientRef.current?.workerFallbackReason,
      error: undefined
    }));
    if (persist) {
      ticksSincePersistRef.current = 0;
      // A project can restore pin levels, but pending scheduler events belong to this run.
      const transientPresses = snapshot.buttonPulses?.filter((pulse) => pulse.phase === "pressed");
      if (transientPresses?.length) {
        const pinValues = { ...snapshot.pinValues };
        for (const { pin } of transientPresses) {
          pinValues[pin] = "HIGH";
          if (pin.startsWith("A")) pinValues[`D${14 + Number(pin.slice(1))}`] = "HIGH";
        }
        persistRef.current({ ...snapshot, pinValues });
      } else {
        persistRef.current(snapshot);
      }
    }
  }, []);

  const fail = useCallback(
    (error: unknown) => {
      const message = errorMessage(error);
      const runtimeInterrupted = clientRef.current !== null;
      clearActiveRuntime();
      setDiagnostics({ status: "error", virtualTimeUs: 0, error: message, runtimeInterrupted });
      errorRef.current?.(message, error instanceof CompileFault ? error.code : undefined);
    },
    [clearActiveRuntime]
  );

  const recordExecutionProof = useCallback((snapshot: FirmwareCircuitRuntimeSnapshot) => {
    const identity = executionIdentityRef.current;
    if (!identity || snapshot.virtualTimeUs <= 0) return;
    setExecutionProof((current) => {
      if (
        current &&
        current.artifactHash === identity.artifactHash &&
        current.artifactRequestId === identity.artifactRequestId &&
        current.sourceHash === identity.sourceHash &&
        current.fqbn === identity.fqbn &&
        current.runtimeKey === identity.runtimeKey
      ) {
        return current;
      }
      return { ...identity, virtualTimeUs: snapshot.virtualTimeUs };
    });
  }, []);

  const enqueue = useCallback(
    <T,>(command: (client: FirmwareSimulationClient) => Promise<T>): Promise<T | undefined> => {
      const client = clientRef.current;
      const generation = generationRef.current;
      if (!client) return Promise.resolve(undefined);
      const execute = async () => {
        if (generation !== generationRef.current || clientRef.current !== client) return undefined;
        const result = await command(client);
        if (generation !== generationRef.current || clientRef.current !== client) return undefined;
        return result;
      };
      const task = commandTailRef.current.then(execute, execute);
      commandTailRef.current = task.then(
        () => undefined,
        () => undefined
      );
      return task.catch((error) => {
        if (generation === generationRef.current && clientRef.current === client) fail(error);
        return undefined;
      });
    },
    [fail]
  );

  const tickRef = useRef<() => Promise<void>>(async () => undefined);
  const scheduleTick = useCallback(() => {
    clearTimer();
    if (!runIntentRef.current || !active) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void tickRef.current();
    }, TICK_INTERVAL_MS);
  }, [active, clearTimer]);

  const runTick = useCallback(async () => {
    if (!runIntentRef.current || !active) return;
    const runId = runIdRef.current;
    let remainingUs = Math.max(1, Math.round(TICK_INTERVAL_MS * 1_000 * Math.max(0.25, Math.min(4, speedRef.current))));
    let snapshot: FirmwareCircuitRuntimeSnapshot | undefined;
    while (remainingUs > 0 && runIntentRef.current) {
      const durationUs = Math.min(remainingUs, MAX_FIRMWARE_SIMULATION_ADVANCE_US);
      snapshot = await enqueue((client) => client.advanceMicroseconds(durationUs));
      if (!snapshot || runId !== runIdRef.current || !runIntentRef.current) return;
      if (!snapshot.running) {
        runIntentRef.current = false;
        break;
      }
      remainingUs -= durationUs;
    }
    if (!snapshot) return;
    ticksSincePersistRef.current += 1;
    recordExecutionProof(snapshot);
    commitSnapshot(snapshot, !snapshot.running || ticksSincePersistRef.current >= 4);
    if (snapshot.running && runIntentRef.current && active) scheduleTick();
  }, [active, commitSnapshot, enqueue, recordExecutionProof, scheduleTick]);
  tickRef.current = runTick;

  const cacheLookup = useCallback((): FirmwareArtifactCacheLookup => ({
    source,
    fqbn,
    libraries,
    toolchainProfile
  }), [fqbn, libraries, source, toolchainProfile]);

  const beginArtifactAttempt = useCallback(() => {
    clearActiveRuntime();
    const controller = new AbortController();
    abortRef.current = controller;
    setDiagnostics({ status: "idle", virtualTimeUs: 0 });
    return { generation: generationRef.current, controller };
  }, [clearActiveRuntime]);

  const initializeArtifact = useCallback(async (
    compiled: FirmwareArtifact,
    generation: number,
    controller: AbortController,
    artifactOrigin: "cache" | "compiler"
  ) => {
    const artifactHash = await sha256Text(compiled.intelHex);
    if (generation !== generationRef.current || controller.signal.aborted) return false;
    const firmwareProject: ProjectDocument = {
      ...projectRef.current,
      generatedSketch: source,
      simulationState: undefined
    };
    const client = await createClient({ project: firmwareProject, artifact: compiled });
    if (generation !== generationRef.current || controller.signal.aborted) {
      await client.dispose();
      return false;
    }
    let snapshot: FirmwareCircuitRuntimeSnapshot;
    try {
      snapshot = await applyFirmwareInputs(client, initialInputsRef.current, 0);
    } catch (error) {
      await client.dispose().catch(() => undefined);
      throw error;
    }
    if (generation !== generationRef.current || controller.signal.aborted) {
      await client.dispose();
      return false;
    }
    clientRef.current = client;
    const unsubscribe = client.onFatalError((error) => {
      if (generation === generationRef.current && clientRef.current === client) fail(error);
    });
    if (generation !== generationRef.current || clientRef.current !== client) {
      unsubscribe();
      return false;
    }
    unsubscribeFatalRef.current = unsubscribe;
    executionIdentityRef.current = {
      artifactHash,
      artifactRequestId: compiled.requestId,
      sourceHash: compiled.manifest.sourceHash,
      fqbn: compiled.manifest.fqbn,
      runtimeKey
    };
    setArtifact(compiled);
    setDiagnostics({
      status: "ready",
      backend: "avr8js-uno-v1",
      isolation: client.isolation,
      capabilities: snapshot.capabilities,
      virtualTimeUs: snapshot.virtualTimeUs,
      artifactHash,
      artifactOrigin,
      sourceHash: compiled.manifest.sourceHash,
      fallbackReason: client.workerFallbackReason
    });
    commitSnapshot(snapshot, false);
    return true;
  }, [commitSnapshot, createClient, fail, runtimeKey, source]);

  const restoreCachedArtifact = useCallback(async (
    generation: number,
    controller: AbortController
  ) => {
    const cached = await artifactCacheRef.current.restore(cacheLookup());
    if (!cached || generation !== generationRef.current || controller.signal.aborted) return false;
    return initializeArtifact(cached, generation, controller, "cache");
  }, [cacheLookup, initializeArtifact]);

  const prepare = useCallback(async () => {
    const { generation, controller } = beginArtifactAttempt();

    try {
      if (await restoreCachedArtifact(generation, controller)) return;
      if (generation !== generationRef.current || controller.signal.aborted) return;
      setDiagnostics({ status: "discovering", virtualTimeUs: 0 });
      const capabilities = await describeCompiler(undefined, { signal: controller.signal });
      const target = resolvePinnedCompilerTarget(capabilities, fqbn, libraries);
      const request = await createCompileRequest({
        requestId: requestId(),
        source,
        fqbn,
        libraries: target.libraries,
        toolchainProfile: target.toolchainProfile
      });
      if (generation !== generationRef.current || controller.signal.aborted) return;
      setDiagnostics((current) => ({ ...current, status: "compiling", sourceHash: request.sourceHash }));
      const compiled = await compileFirmware(adapterRef.current, request, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (generation === generationRef.current) {
            setDiagnostics((current) => ({ ...current, status: "compiling", progress }));
          }
        }
      });
      if (generation !== generationRef.current || controller.signal.aborted) return;
      await artifactCacheRef.current.store({ ...cacheLookup(), toolchainProfile: target.toolchainProfile }, compiled);
      if (generation !== generationRef.current || controller.signal.aborted) return;
      await initializeArtifact(compiled, generation, controller, "compiler");
    } catch (error) {
      if (generation !== generationRef.current || controller.signal.aborted) return;
      fail(error);
    }
  }, [beginArtifactAttempt, cacheLookup, describeCompiler, fail, fqbn, initializeArtifact, libraries, restoreCachedArtifact, source]);

  const startRun = useCallback((operation: (client: FirmwareSimulationClient) => Promise<FirmwareCircuitRuntimeSnapshot>) => {
    if (!active || !clientRef.current || runIntentRef.current) return;
    const runId = ++runIdRef.current;
    runIntentRef.current = true;
    void enqueue(operation).then((snapshot) => {
      if (!snapshot || runId !== runIdRef.current || !runIntentRef.current) return;
      commitSnapshot(snapshot);
      scheduleTick();
    });
  }, [active, commitSnapshot, enqueue, scheduleTick]);

  const run = useCallback((condition?: FirmwareEdgeCondition) => {
    startRun((client) => condition ? client.runToEdge(condition) : client.run());
  }, [startRun]);

  const runToAdc = useCallback((condition: FirmwareAdcCondition) => {
    startRun((client) => client.runToAdc(condition));
  }, [startRun]);

  const runToSerial = useCallback((text: string) => {
    startRun((client) => client.runToSerial(text));
  }, [startRun]);

  const pause = useCallback(() => {
    runIntentRef.current = false;
    clearTimer();
    return enqueue((client) => client.pause()).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [clearTimer, commitSnapshot, enqueue]);

  const step = useCallback((durationUs = DEFAULT_FIRMWARE_STEP_US) => {
    if (!Number.isInteger(durationUs) || durationUs < 1 || durationUs > MAX_FIRMWARE_SIMULATION_ADVANCE_US) return;
    runIntentRef.current = false;
    clearTimer();
    void enqueue(async (client) => {
      await client.run();
      const snapshot = await client.advanceMicroseconds(durationUs);
      await client.pause();
      return { ...snapshot, running: false };
    }).then((snapshot) => {
      if (snapshot) {
        recordExecutionProof(snapshot);
        commitSnapshot(snapshot);
      }
    });
  }, [clearTimer, commitSnapshot, enqueue, recordExecutionProof]);

  const restart = useCallback((operation: (client: FirmwareSimulationClient) => Promise<FirmwareCircuitRuntimeSnapshot>, resetInputs = false) => {
    runIntentRef.current = false;
    clearTimer();
    void enqueue(async (client) => {
      await operation(client);
      return applyFirmwareInputs(client, initialInputsRef.current, 0, resetInputs);
    }).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [clearTimer, commitSnapshot, enqueue]);

  const reset = useCallback(() => restart((client) => client.reset(), true), [restart]);

  const restartWithLcdAddress = useCallback((componentId: string, address: number) => {
    restart((client) => client.restartWithLcdAddress(componentId, address));
  }, [restart]);

  const applySimulationInput = useCallback(async (
    command: (client: FirmwareSimulationClient) => Promise<FirmwareCircuitRuntimeSnapshot>
  ): Promise<string | undefined> => {
    const result = await enqueue(async (client) => {
      try {
        return { snapshot: await command(client) };
      } catch (error) {
        return { error: errorMessage(error) };
      }
    });
    if (!result) return "The compiled simulation changed. Try again when it is ready.";
    if (result.snapshot) commitSnapshot(result.snapshot);
    return result.error;
  }, [commitSnapshot, enqueue]);

  const queueSerialText = useCallback((text: string) =>
    applySimulationInput((client) => client.queueSerialText(text)), [applySimulationInput]);

  const setDividerResistance = useCallback((adjustment: FirmwareDividerAdjustment) =>
    applySimulationInput((client) => client.setDividerResistance(adjustment)), [applySimulationInput]);

  const scheduleButtonPulse = useCallback((pin: string, durationMs: number) => {
    void enqueue((client) => client.scheduleButtonPulse(pin, durationMs)).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [commitSnapshot, enqueue]);

  const scheduleAnalogStep = useCallback((pin: string, value: number, delayMs: number) => {
    void enqueue((client) => client.scheduleAnalogStep(pin, value, delayMs)).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [commitSnapshot, enqueue]);

  const setInput = useCallback(
    (target: RuntimeBoardInputTarget, value: PinValue) => {
      if (!clientRef.current) return;
      const key = inputKey(target);
      const pending = typeof value === "number" && Number.isFinite(value) ? { value } : undefined;
      if (pending) setPendingNumericInputs((current) => new Map(current).set(key, pending));

      const atUs = snapshotRef.current?.virtualTimeUs ?? 0;
      const operation = typeof target === "string"
        ? (() => {
            const normalizedPin = target.trim().toUpperCase();
            return /^A[0-5]$/u.test(normalizedPin) && typeof value === "number"
              ? (client: FirmwareSimulationClient) => client.scheduleAnalogInput(atUs, normalizedPin, value)
              : (client: FirmwareSimulationClient) => client.scheduleDigitalInput(atUs, normalizedPin, digitalValue(value));
          })()
        : (client: FirmwareSimulationClient) => applyFirmwareComponentInput(client, target, value);
      void enqueue(operation).then((snapshot) => {
        if (snapshot) {
          if (!snapshot.running && snapshot.edgeRun?.status === "matched") {
            runIntentRef.current = false;
            clearTimer();
          }
          commitSnapshot(snapshot);
        }
        if (pending) setPendingNumericInputs((current) => {
          // A worker response for an older value must leave the newest edit visible.
          if (current.get(key) !== pending) return current;
          const next = new Map(current);
          next.delete(key);
          return next;
        });
      });
    },
    [clearTimer, commitSnapshot, enqueue]
  );

  const readPendingNumericInput = useCallback(
    (target: RuntimeBoardInputTarget) => pendingNumericInputs.get(inputKey(target))?.value,
    [pendingNumericInputs]
  );

  useEffect(() => {
    clearActiveRuntime();
    cacheRestoreKeyRef.current = null;
    setDiagnostics({ status: "idle", virtualTimeUs: 0 });
  }, [clearActiveRuntime, runtimeKey, source]);

  useEffect(() => {
    if (!active || cacheRestoreKeyRef.current === runtimeKey) return;
    cacheRestoreKeyRef.current = runtimeKey;
    const { generation, controller } = beginArtifactAttempt();
    void restoreCachedArtifact(generation, controller).catch((error) => {
      if (generation !== generationRef.current || controller.signal.aborted) return;
      fail(error);
    });
  }, [active, beginArtifactAttempt, fail, restoreCachedArtifact, runtimeKey]);

  useEffect(() => {
    if (!active) void pause();
  }, [active, pause]);

  useEffect(
    () => lifecycle.onChange((state) => {
      if (state === "background") void pause();
    }),
    [lifecycle, pause]
  );

  useEffect(() => stopRuntime, [stopRuntime]);

  return {
    artifact,
    runtimeSnapshot,
    diagnostics,
    executionProof,
    isRunning: diagnostics.status === "running",
    prepare,
    run,
    runToAdc,
    runToSerial,
    pause,
    step,
    reset,
    restartWithLcdAddress,
    queueSerialText,
    setDividerResistance,
    scheduleButtonPulse,
    scheduleAnalogStep,
    readPendingNumericInput,
    setInput
  };
}
