import {
  SIMULATION_PROTOCOL_VERSION,
  type ScheduledSimulationInput,
  type SimulationCapabilityReport,
  type SimulationCommand,
  type SimulationInputTarget,
  type SimulationRequest,
  type SimulationResult,
  type SimulationSessionConfig,
  type SimulationSnapshot,
  type SimulationTrace
} from "./protocol";
import type { DividerAdjustment } from "../electricalSafety";
import {
  MainThreadSimulationTransport,
  WorkerSimulationTransport,
  createBundledSimulationWorker,
  type SimulationTransport,
  type SimulationWorkerLike
} from "./transport";
import type { PinValue, SimulationState } from "@abl/block-schema";

export type SimulationSnapshotListener = (snapshot: SimulationSnapshot) => void;

export type SimulationClientOptions = {
  forceMainThread?: boolean;
  workerFactory?: () => SimulationWorkerLike;
  transport?: SimulationTransport;
};

export class SimulationRuntimeClient {
  readonly isolation: SimulationTransport["kind"];
  readonly workerFallbackReason?: string;
  private nextRequestId = 1;
  private disposed = false;
  private readonly listeners = new Set<SimulationSnapshotListener>();

  constructor(private readonly transport: SimulationTransport, workerFallbackReason?: string) {
    this.isolation = transport.kind;
    this.workerFallbackReason = workerFallbackReason;
  }

  async initialize(config: SimulationSessionConfig): Promise<SimulationSnapshot> {
    const result = await this.send({ type: "initialize", config });
    return this.expectSnapshot(result);
  }

  async run(realDeltaUs = 0, maxOperations?: number): Promise<SimulationSnapshot> {
    const result = await this.send({ type: "run", realDeltaUs, maxOperations });
    return this.expectSnapshot(result);
  }

  async advance(realDeltaUs: number, maxOperations?: number): Promise<SimulationSnapshot> {
    const result = await this.send({ type: "advance", realDeltaUs, maxOperations });
    return this.expectSnapshot(result);
  }

  async pause(): Promise<SimulationSnapshot> {
    return this.expectSnapshot(await this.send({ type: "pause" }));
  }

  async step(): Promise<SimulationSnapshot> {
    return this.expectSnapshot(await this.send({ type: "step" }));
  }

  async finishWait(): Promise<SimulationSnapshot> {
    return this.expectSnapshot(await this.send({ type: "finish-wait" }));
  }

  async reset(state?: SimulationState): Promise<SimulationSnapshot> {
    return this.expectSnapshot(await this.send({ type: "reset", state }));
  }

  async setSpeed(speed: number): Promise<SimulationSnapshot> {
    return this.expectSnapshot(await this.send({ type: "set-speed", speed }));
  }

  async setDividerResistance(adjustment: DividerAdjustment): Promise<SimulationSnapshot> {
    return this.expectSnapshot(await this.send({ type: "set-divider", adjustment }));
  }

  async scheduleInput(
    atUs: number,
    target: SimulationInputTarget,
    value: PinValue
  ): Promise<{ input: ScheduledSimulationInput; snapshot: SimulationSnapshot }> {
    const result = await this.send({ type: "schedule-input", atUs, target, value });
    if (result.type !== "scheduled-input") {
      throw new Error(`Expected scheduled-input response, received ${result.type}.`);
    }
    this.publish(result.snapshot);
    return { input: result.input, snapshot: result.snapshot };
  }

  async cancelInput(inputId: string): Promise<{ cancelled: boolean; snapshot: SimulationSnapshot }> {
    const result = await this.send({ type: "cancel-input", inputId });
    if (result.type !== "cancelled-input") {
      throw new Error(`Expected cancelled-input response, received ${result.type}.`);
    }
    this.publish(result.snapshot);
    return { cancelled: result.cancelled, snapshot: result.snapshot };
  }

  async getSnapshot(): Promise<SimulationSnapshot> {
    return this.expectSnapshot(await this.send({ type: "get-snapshot" }), false);
  }

  async getCapabilities(): Promise<SimulationCapabilityReport> {
    const result = await this.send({ type: "get-capabilities" });
    if (result.type !== "capabilities") {
      throw new Error(`Expected capabilities response, received ${result.type}.`);
    }
    return result.capabilities;
  }

  async getTrace(): Promise<SimulationTrace> {
    const result = await this.send({ type: "get-trace" });
    if (result.type !== "trace") {
      throw new Error(`Expected trace response, received ${result.type}.`);
    }
    return result.trace;
  }

  subscribe(listener: SimulationSnapshotListener): () => void {
    this.assertActive();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onFatalError(listener: (error: Error) => void): () => void {
    return this.transport.onFatalError?.(listener) ?? (() => undefined);
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    this.transport.dispose();
  }

  private async send(command: SimulationCommand): Promise<SimulationResult> {
    this.assertActive();
    const request: SimulationRequest = {
      protocolVersion: SIMULATION_PROTOCOL_VERSION,
      kind: "request",
      requestId: this.nextRequestId,
      command
    };
    this.nextRequestId += 1;
    const response = await this.transport.request(request);
    if (!response.ok) {
      const error = new Error(response.error.message);
      error.name = response.error.name;
      throw error;
    }
    return response.result;
  }

  private expectSnapshot(result: SimulationResult, publish = true): SimulationSnapshot {
    if (result.type !== "snapshot") {
      throw new Error(`Expected snapshot response, received ${result.type}.`);
    }
    if (publish) this.publish(result.snapshot);
    return result.snapshot;
  }

  private publish(snapshot: SimulationSnapshot): void {
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new Error("Simulation client has been disposed.");
    }
  }
}

export async function createSimulationRuntimeClient(
  config: SimulationSessionConfig,
  options: SimulationClientOptions = {}
): Promise<SimulationRuntimeClient> {
  let transport = options.transport;
  let workerFallbackReason: string | undefined;
  if (!transport && !options.forceMainThread && (options.workerFactory || typeof Worker !== "undefined")) {
    try {
      transport = new WorkerSimulationTransport((options.workerFactory ?? createBundledSimulationWorker)());
    } catch (error) {
      workerFallbackReason = error instanceof Error ? error.message : String(error);
      transport = undefined;
    }
  }
  transport ??= new MainThreadSimulationTransport();

  const client = new SimulationRuntimeClient(transport, workerFallbackReason);
  try {
    await client.initialize(config);
    return client;
  } catch (error) {
    transport.dispose();
    if (!options.transport && transport.kind === "worker") {
      const fallbackTransport = new MainThreadSimulationTransport();
      const fallbackClient = new SimulationRuntimeClient(
        fallbackTransport,
        error instanceof Error ? error.message : String(error)
      );
      try {
        await fallbackClient.initialize(config);
        return fallbackClient;
      } catch (fallbackError) {
        fallbackTransport.dispose();
        throw fallbackError;
      }
    }
    throw error;
  }
}
