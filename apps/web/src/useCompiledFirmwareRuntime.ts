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
  type CompilerAdapter,
  type CompilerLibrary,
  type FirmwareArtifact,
  type LocalAgentCompilerCapabilities
} from "./compilerAdapter";
import {
  MAX_FIRMWARE_SIMULATION_ADVANCE_US,
  createFirmwareSimulationClient,
  type FirmwareCircuitRuntimeSnapshot,
  type FirmwareSimulationCapabilityReport,
  type FirmwareSimulationClient
} from "./firmwareSimulation";
import type { AppLifecycleGateway } from "./platform/contracts";
import type { RuntimeBoardInputTarget, RuntimeBoardInputValue } from "./boardInputs";
import {
  defaultFirmwareArtifactCache,
  type FirmwareArtifactCache,
  type FirmwareArtifactCacheLookup
} from "./firmwareArtifactCache";

const TICK_INTERVAL_MS = 50;
const STEP_DURATION_US = 1_000;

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
  runtimeKey: string;
  initialInputs?: readonly RuntimeBoardInputValue[];
  active: boolean;
  speed: number;
  lifecycle: AppLifecycleGateway;
  onPersistSnapshot: (snapshot: FirmwareCircuitRuntimeSnapshot) => void;
  onError?: (message: string) => void;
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
  atUs: number
) {
  let snapshot: FirmwareCircuitRuntimeSnapshot | undefined;
  for (const input of inputs) {
    if (input.target) {
      snapshot = await applyFirmwareComponentInput(client, input.target, input.value);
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
  return Promise.reject(new Error(`Unsupported compiled component input: ${target.key}`));
}

export function useCompiledFirmwareRuntime({
  project,
  source,
  fqbn,
  libraries,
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
  const [executionProof, setExecutionProof] = useState<CompiledFirmwareExecutionProof | null>(null);
  const [diagnostics, setDiagnostics] = useState<CompiledFirmwareRuntimeDiagnostics>({
    status: "idle",
    virtualTimeUs: 0
  });
  const clientRef = useRef<FirmwareSimulationClient | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  const runIntentRef = useRef(false);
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
      persistRef.current(snapshot);
    }
  }, []);

  const fail = useCallback(
    (error: unknown) => {
      const message = errorMessage(error);
      runIntentRef.current = false;
      clearTimer();
      setExecutionProof(null);
      setDiagnostics((current) => ({ ...current, status: "error", error: message }));
      errorRef.current?.(message);
    },
    [clearTimer]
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
    let remainingUs = Math.max(1, Math.round(TICK_INTERVAL_MS * 1_000 * Math.max(0.25, Math.min(4, speedRef.current))));
    let snapshot: FirmwareCircuitRuntimeSnapshot | undefined;
    while (remainingUs > 0 && runIntentRef.current) {
      const durationUs = Math.min(remainingUs, MAX_FIRMWARE_SIMULATION_ADVANCE_US);
      snapshot = await enqueue((client) => client.advanceMicroseconds(durationUs));
      if (!snapshot) return;
      remainingUs -= durationUs;
    }
    if (!snapshot) return;
    ticksSincePersistRef.current += 1;
    recordExecutionProof(snapshot);
    commitSnapshot(snapshot, ticksSincePersistRef.current >= 4);
    if (snapshot.running && runIntentRef.current && active) scheduleTick();
  }, [active, commitSnapshot, enqueue, recordExecutionProof, scheduleTick]);
  tickRef.current = runTick;

  const cacheLookup = useCallback((): FirmwareArtifactCacheLookup => ({
    source,
    fqbn,
    libraries
  }), [fqbn, libraries, source]);

  const beginArtifactAttempt = useCallback((status: "idle" | "discovering") => {
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    runIntentRef.current = false;
    clearTimer();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const previousClient = clientRef.current;
    clientRef.current = null;
    if (previousClient) void previousClient.dispose();
    setArtifact(null);
    setRuntimeSnapshot(null);
    setExecutionProof(null);
    executionIdentityRef.current = null;
    snapshotRef.current = null;
    setDiagnostics({ status, virtualTimeUs: 0 });
    return { generation, controller };
  }, [clearTimer]);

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
      await client.dispose();
      throw error;
    }
    if (generation !== generationRef.current || controller.signal.aborted) {
      await client.dispose();
      return false;
    }
    clientRef.current = client;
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
  }, [commitSnapshot, createClient, runtimeKey, source]);

  const restoreCachedArtifact = useCallback(async (
    generation: number,
    controller: AbortController
  ) => {
    const cached = await artifactCacheRef.current.restore(cacheLookup());
    if (!cached || generation !== generationRef.current || controller.signal.aborted) return false;
    return initializeArtifact(cached, generation, controller, "cache");
  }, [cacheLookup, initializeArtifact]);

  const prepare = useCallback(async () => {
    const { generation, controller } = beginArtifactAttempt("idle");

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
      await artifactCacheRef.current.store(cacheLookup(), compiled);
      if (generation !== generationRef.current || controller.signal.aborted) return;
      await initializeArtifact(compiled, generation, controller, "compiler");
    } catch (error) {
      if (generation !== generationRef.current || controller.signal.aborted) return;
      fail(error);
    }
  }, [beginArtifactAttempt, cacheLookup, describeCompiler, fail, fqbn, initializeArtifact, libraries, restoreCachedArtifact, source]);

  const run = useCallback(() => {
    if (!active || !clientRef.current) return;
    runIntentRef.current = true;
    void enqueue((client) => client.run()).then((snapshot) => {
      if (!snapshot) return;
      commitSnapshot(snapshot);
      scheduleTick();
    });
  }, [active, commitSnapshot, enqueue, scheduleTick]);

  const pause = useCallback(() => {
    runIntentRef.current = false;
    clearTimer();
    return enqueue((client) => client.pause()).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [clearTimer, commitSnapshot, enqueue]);

  const step = useCallback(() => {
    runIntentRef.current = false;
    clearTimer();
    void enqueue(async (client) => {
      await client.run();
      const snapshot = await client.advanceMicroseconds(STEP_DURATION_US);
      await client.pause();
      return { ...snapshot, running: false };
    }).then((snapshot) => {
      if (snapshot) {
        recordExecutionProof(snapshot);
        commitSnapshot(snapshot);
      }
    });
  }, [clearTimer, commitSnapshot, enqueue, recordExecutionProof]);

  const reset = useCallback(() => {
    runIntentRef.current = false;
    clearTimer();
    void enqueue(async (client) => {
      await client.reset();
      return applyFirmwareInputs(client, initialInputsRef.current, 0);
    }).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [clearTimer, commitSnapshot, enqueue]);

  const setInput = useCallback(
    (target: RuntimeBoardInputTarget, value: PinValue) => {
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
        if (snapshot) commitSnapshot(snapshot);
      });
    },
    [commitSnapshot, enqueue]
  );

  useEffect(() => {
    generationRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    runIntentRef.current = false;
    clearTimer();
    setArtifact(null);
    setRuntimeSnapshot(null);
    setExecutionProof(null);
    executionIdentityRef.current = null;
    snapshotRef.current = null;
    cacheRestoreKeyRef.current = null;
    setDiagnostics({ status: "idle", virtualTimeUs: 0 });
    const client = clientRef.current;
    clientRef.current = null;
    if (client) void client.dispose();
  }, [clearTimer, runtimeKey, source]);

  useEffect(() => {
    if (!active || cacheRestoreKeyRef.current === runtimeKey) return;
    cacheRestoreKeyRef.current = runtimeKey;
    const { generation, controller } = beginArtifactAttempt("idle");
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

  useEffect(() => () => {
    generationRef.current += 1;
    abortRef.current?.abort();
    runIntentRef.current = false;
    clearTimer();
    const client = clientRef.current;
    clientRef.current = null;
    if (client) void client.dispose();
  }, [clearTimer]);

  return {
    artifact,
    runtimeSnapshot,
    diagnostics,
    executionProof,
    isRunning: diagnostics.status === "running",
    prepare,
    run,
    pause,
    step,
    reset,
    setInput
  };
}
