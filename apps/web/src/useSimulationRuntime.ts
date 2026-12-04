import { useCallback, useEffect, useRef, useState } from "react";
import type { PinValue } from "@abl/block-schema";
import { normalizeBehavioralPinValues, type CircuitRuntimeSnapshot } from "./circuitRuntime";
import type { AppLifecycleGateway } from "./platform/contracts";
import type { RuntimeBoardInputTarget, RuntimeBoardInputValue } from "./boardInputs";
import type { DividerAdjustment } from "./electricalSafety";
import {
  createSimulationRuntimeClient,
  toCircuitRuntimeSnapshot,
  type SimulationCapabilityReport,
  type SimulationRuntimeClient,
  type SimulationSessionConfig,
  type SimulationSnapshot
} from "./simulation";

const TICK_INTERVAL_MS = 60;
const TICK_DELTA_US = TICK_INTERVAL_MS * 1_000;
const OPERATIONS_PER_TICK = 40;

export type SimulationRuntimeStatus = "initializing" | "ready" | "running" | "paused" | "halted" | "error";

export type SimulationRuntimeDiagnostics = {
  status: SimulationRuntimeStatus;
  isolation?: "worker" | "main-thread";
  backend?: SimulationCapabilityReport["backend"];
  capabilities?: SimulationCapabilityReport;
  fallbackReason?: string;
  virtualTimeUs: number;
  traceDigest?: string;
  error?: string;
};

type Options = {
  config: SimulationSessionConfig;
  runtimeKey: string;
  initialInputs?: readonly RuntimeBoardInputValue[];
  active: boolean;
  speed: number;
  lifecycle: AppLifecycleGateway;
  onPersistSnapshot: (snapshot: CircuitRuntimeSnapshot) => void;
  onError?: (message: string) => void;
  onBackgroundPaused?: () => void;
};

type Command<T> = (client: SimulationRuntimeClient) => Promise<T>;

function initialLegacySnapshot(
  config?: SimulationSessionConfig,
  initialInputs: readonly RuntimeBoardInputValue[] = []
): CircuitRuntimeSnapshot {
  const initialState = config?.initialState;
  const savedState = config?.project.simulationState;
  const initialComponentState = Object.fromEntries(
    Object.entries(initialState?.componentState ?? savedState?.componentState ?? {}).map(
      ([componentId, values]) => [componentId, { ...values }]
    )
  ) as Record<string, Record<string, PinValue>>;
  for (const input of initialInputs) {
    if (!input.target) continue;
    const state = (initialComponentState[input.target.componentId] = initialComponentState[input.target.componentId] ?? {});
    state[input.target.key] = input.value;
  }
  return {
    pinValues: {
      ...normalizeBehavioralPinValues(initialState?.pinValues ?? savedState?.pinValues),
      ...Object.fromEntries(initialInputs.filter((input) => !input.target).map((input) => [input.pin, input.value]))
    },
    componentState: initialComponentState,
    serialLog: [...(initialState?.serialLog ?? savedState?.serialLog ?? [])],
    running: false,
    stepIndex: initialState?.stepIndex ?? savedState?.stepIndex ?? 0,
    delayRemainingMs: initialState?.delayRemainingMs ?? savedState?.delayRemainingMs ?? 0,
    warnings: []
  };
}

export function simulationSeedFromKey(key: string): number {
  let hash = 0x81_1c_9d_c5;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01_00_01_93);
  }
  return hash >>> 0;
}

export function diagnosticsFromSimulationSnapshot(
  snapshot: SimulationSnapshot,
  fallbackReason?: string
): SimulationRuntimeDiagnostics {
  return {
    status: snapshot.lifecycle === "disposed" ? "paused" : snapshot.lifecycle,
    isolation: snapshot.capabilities.isolation,
    backend: snapshot.capabilities.backend,
    capabilities: snapshot.capabilities,
    fallbackReason,
    virtualTimeUs: snapshot.virtualTimeUs,
    traceDigest: snapshot.trace.digest
  };
}

async function applySimulationInputs(
  client: SimulationRuntimeClient,
  inputs: readonly RuntimeBoardInputValue[],
  atUs: number,
  reset = false
) {
  let snapshot: SimulationSnapshot | undefined;
  for (const input of inputs) {
    const result = await client.scheduleInput(
      atUs,
      input.target ?? { kind: "pin", pin: input.pin },
      reset ? input.resetValue ?? input.value : input.value
    );
    snapshot = result.snapshot;
  }
  return snapshot ?? client.getSnapshot();
}

export function useSimulationRuntime({
  config,
  runtimeKey,
  initialInputs = [],
  active,
  speed,
  lifecycle,
  onPersistSnapshot,
  onError,
  onBackgroundPaused
}: Options) {
  const [runtimeSnapshot, setRuntimeSnapshot] = useState<CircuitRuntimeSnapshot>(() => initialLegacySnapshot(config, initialInputs));
  const [diagnostics, setDiagnostics] = useState<SimulationRuntimeDiagnostics>({
    status: "initializing",
    virtualTimeUs: 0
  });
  const [isRunning, setIsRunning] = useState(false);
  const [restartAttempt, setRestartAttempt] = useState(0);
  const clientRef = useRef<SimulationRuntimeClient | null>(null);
  const unsubscribeFatalRef = useRef<(() => void) | null>(null);
  const simulationSnapshotRef = useRef<SimulationSnapshot | null>(null);
  const commandTailRef = useRef<Promise<void>>(Promise.resolve());
  const generationRef = useRef(0);
  const tickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickRef = useRef<() => Promise<void>>(async () => undefined);
  const ticksSincePersistRef = useRef(0);
  const runIntentRef = useRef(false);
  const activeRef = useRef(active);
  const speedRef = useRef(speed);
  const persistRef = useRef(onPersistSnapshot);
  const errorRef = useRef(onError);
  const backgroundPausedRef = useRef(onBackgroundPaused);
  const initialInputsRef = useRef(initialInputs);

  activeRef.current = active;
  speedRef.current = speed;
  persistRef.current = onPersistSnapshot;
  errorRef.current = onError;
  backgroundPausedRef.current = onBackgroundPaused;
  initialInputsRef.current = initialInputs;

  const clearTickTimer = useCallback(() => {
    if (tickTimerRef.current === null) return;
    clearTimeout(tickTimerRef.current);
    tickTimerRef.current = null;
  }, []);

  const stopRuntime = useCallback(() => {
    generationRef.current += 1;
    runIntentRef.current = false;
    clearTickTimer();
    const client = clientRef.current;
    clientRef.current = null;
    unsubscribeFatalRef.current?.();
    unsubscribeFatalRef.current = null;
    simulationSnapshotRef.current = null;
    commandTailRef.current = Promise.resolve();
    ticksSincePersistRef.current = 0;
    if (client) void client.dispose().catch(() => undefined);
  }, [clearTickTimer]);

  const commitSnapshot = useCallback((snapshot: SimulationSnapshot, persist = true) => {
    simulationSnapshotRef.current = snapshot;
    const legacySnapshot = toCircuitRuntimeSnapshot(snapshot);
    setRuntimeSnapshot(legacySnapshot);
    setIsRunning(snapshot.running);
    setDiagnostics(diagnosticsFromSimulationSnapshot(snapshot, clientRef.current?.workerFallbackReason));
    if (snapshot.halted) {
      runIntentRef.current = false;
    }
    if (persist) {
      ticksSincePersistRef.current = 0;
      persistRef.current(legacySnapshot);
    }
  }, []);

  const handleError = useCallback(
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      stopRuntime();
      setIsRunning(false);
      setDiagnostics({ status: "error", virtualTimeUs: 0, error: message });
      setRuntimeSnapshot(initialLegacySnapshot());
      errorRef.current?.(message);
    },
    [stopRuntime]
  );

  const restart = useCallback(() => {
    setRestartAttempt((current) => current + 1);
  }, []);

  const enqueue = useCallback(
    function enqueueCommand<T>(command: Command<T>): Promise<T | undefined> {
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
        if (generation === generationRef.current && clientRef.current === client) {
          handleError(error);
        }
        return undefined;
      });
    },
    [handleError]
  );

  const scheduleTick = useCallback(() => {
    clearTickTimer();
    if (!runIntentRef.current || !activeRef.current) return;
    tickTimerRef.current = setTimeout(() => {
      tickTimerRef.current = null;
      void tickRef.current();
    }, TICK_INTERVAL_MS);
  }, [clearTickTimer]);

  const runTick = useCallback(async () => {
    if (!runIntentRef.current || !activeRef.current) return;
    const snapshot = await enqueue((client) => client.advance(TICK_DELTA_US, OPERATIONS_PER_TICK));
    if (!snapshot) return;
    ticksSincePersistRef.current += 1;
    commitSnapshot(snapshot, Boolean(snapshot.halted) || ticksSincePersistRef.current >= 4);
    if (snapshot.running && !snapshot.halted && runIntentRef.current && activeRef.current) {
      scheduleTick();
    }
  }, [commitSnapshot, enqueue, scheduleTick]);
  tickRef.current = runTick;

  const pause = useCallback(() => {
    runIntentRef.current = false;
    clearTickTimer();
    setIsRunning(false);
    return enqueue((client) => client.pause()).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [clearTickTimer, commitSnapshot, enqueue]);

  const run = useCallback(() => {
    if (!activeRef.current) return;
    runIntentRef.current = true;
    void enqueue(async (client) => {
      if (simulationSnapshotRef.current?.halted) {
        await client.reset();
        await applySimulationInputs(client, initialInputsRef.current, 0);
      }
      return client.run();
    }).then((snapshot) => {
      if (!snapshot) return;
      commitSnapshot(snapshot);
      if (snapshot.running && !snapshot.halted && runIntentRef.current && activeRef.current) {
        scheduleTick();
      }
    });
  }, [commitSnapshot, enqueue, scheduleTick]);

  const step = useCallback(() => {
    runIntentRef.current = false;
    clearTickTimer();
    setIsRunning(false);
    void enqueue(async (client) => {
      if (simulationSnapshotRef.current?.halted) {
        await client.reset();
        await applySimulationInputs(client, initialInputsRef.current, 0);
      }
      return client.step();
    }).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [clearTickTimer, commitSnapshot, enqueue]);

  const finishWait = useCallback(() => {
    if (runIntentRef.current) return;
    void enqueue(client => client.finishWait()).then(snapshot => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [commitSnapshot, enqueue]);

  const reset = useCallback(() => {
    runIntentRef.current = false;
    clearTickTimer();
    setIsRunning(false);
    void enqueue(async (client) => {
      await client.reset();
      return applySimulationInputs(client, initialInputsRef.current, 0, true);
    }).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot);
    });
  }, [clearTickTimer, commitSnapshot, enqueue]);

  const setInput = useCallback(
    (target: RuntimeBoardInputTarget, value: PinValue) => {
      const atUs = simulationSnapshotRef.current?.virtualTimeUs ?? 0;
      const simulationTarget = typeof target === "string" ? { kind: "pin" as const, pin: target } : target;
      void enqueue((client) => client.scheduleInput(atUs, simulationTarget, value)).then((result) => {
        if (result) commitSnapshot(result.snapshot);
      });
    },
    [commitSnapshot, enqueue]
  );

  const setDividerResistance = useCallback(async (adjustment: DividerAdjustment) => {
    const result = await enqueue(async (client) => {
      try {
        return { snapshot: await client.setDividerResistance(adjustment) };
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
      }
    });
    if (result?.snapshot) {
      commitSnapshot(result.snapshot);
      return undefined;
    }
    return result?.error ?? "The simulator changed. Try again.";
  }, [commitSnapshot, enqueue]);

  useEffect(() => {
    stopRuntime();
    const generation = generationRef.current;
    setIsRunning(false);
    setRuntimeSnapshot(initialLegacySnapshot(config, initialInputsRef.current));
    setDiagnostics({ status: "initializing", virtualTimeUs: 0 });

    void createSimulationRuntimeClient({
      ...config,
      seed: config.seed ?? simulationSeedFromKey(runtimeKey),
      initialSpeed: speedRef.current
    })
      .then(async (client) => {
        if (generation !== generationRef.current) {
          await client.dispose();
          return;
        }
        clientRef.current = client;
        const unsubscribe = client.onFatalError((error) => {
          if (generation === generationRef.current && clientRef.current === client) handleError(error);
        });
        if (generation !== generationRef.current || clientRef.current !== client) {
          unsubscribe();
          return;
        }
        unsubscribeFatalRef.current = unsubscribe;
        const snapshot = await applySimulationInputs(client, initialInputsRef.current, 0);
        if (generation === generationRef.current && clientRef.current === client) commitSnapshot(snapshot, false);
      })
      .catch((error) => {
        if (generation === generationRef.current) handleError(error);
      });

    return () => {
      if (generation === generationRef.current) stopRuntime();
    };
  }, [commitSnapshot, config, handleError, restartAttempt, runtimeKey, stopRuntime]);

  useEffect(() => {
    const normalizedSpeed = Math.max(0.1, Math.min(16, speed));
    void enqueue((client) => client.setSpeed(normalizedSpeed)).then((snapshot) => {
      if (snapshot) commitSnapshot(snapshot, false);
    });
  }, [commitSnapshot, enqueue, speed]);

  useEffect(() => {
    if (!active) pause();
  }, [active, pause]);

  useEffect(() => {
    return lifecycle.onChange((state) => {
      if (state !== "background") return;
      void pause().then(() => {
        if (!simulationSnapshotRef.current?.running) backgroundPausedRef.current?.();
      });
    });
  }, [lifecycle, pause]);

  return {
    runtimeSnapshot,
    diagnostics,
    isRunning,
    run,
    pause,
    step,
    finishWait,
    reset,
    restart,
    setInput,
    setDividerResistance
  };
}
