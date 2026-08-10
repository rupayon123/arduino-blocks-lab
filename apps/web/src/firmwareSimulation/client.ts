import {
  FIRMWARE_SIMULATION_PROTOCOL_VERSION,
  type FirmwareCircuitRuntimeSnapshot,
  type FirmwareSimulationCapabilityReport,
  type FirmwareSimulationCommand,
  type FirmwareSimulationRequest,
  type FirmwareSimulationResult,
  type FirmwareSimulationSessionConfig
} from "./protocol";
import {
  MainThreadFirmwareSimulationTransport,
  WorkerFirmwareSimulationTransport,
  createBundledFirmwareSimulationWorker,
  type FirmwareSimulationTransport,
  type FirmwareSimulationWorkerLike
} from "./transport";
import { prepareFirmwareSimulationSession } from "./validation";

export type FirmwareSimulationClientOptions = {
  forceMainThread?: boolean;
  workerFactory?: () => FirmwareSimulationWorkerLike;
  transport?: FirmwareSimulationTransport;
};

export class FirmwareSimulationClient {
  readonly isolation: FirmwareSimulationTransport["kind"];
  readonly workerFallbackReason?: string;
  private nextRequestId = 1;
  private disposed = false;

  constructor(private readonly transport: FirmwareSimulationTransport, workerFallbackReason?: string) {
    this.isolation = transport.kind;
    this.workerFallbackReason = workerFallbackReason;
  }

  async initialize(config: Awaited<ReturnType<typeof prepareFirmwareSimulationSession>>): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(await this.send({ type: "initialize", config }));
  }

  async run(): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(await this.send({ type: "run" }));
  }

  async pause(): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(await this.send({ type: "pause" }));
  }

  async advanceMicroseconds(durationUs: number): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(await this.send({ type: "advance", durationUs }));
  }

  async reset(): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(await this.send({ type: "reset" }));
  }

  async scheduleDigitalInput(atUs: number, pin: string, value: boolean): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(await this.send({ type: "schedule-digital-input", atUs, pin, value }));
  }

  async scheduleAnalogInput(atUs: number, pin: string, value: number): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(await this.send({ type: "schedule-analog-input", atUs, pin, value }));
  }

  async setUltrasonicDistance(componentId: string, distanceCm: number): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(
      await this.send({ type: "set-ultrasonic-distance", componentId, distanceCm })
    );
  }

  async setDhtReading(
    componentId: string,
    reading: { humidity?: number; temperatureC?: number }
  ): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(
      await this.send({ type: "set-dht-reading", componentId, ...reading })
    );
  }

  async getSnapshot(): Promise<FirmwareCircuitRuntimeSnapshot> {
    return this.expectSnapshot(await this.send({ type: "get-snapshot" }));
  }

  async getCapabilities(): Promise<FirmwareSimulationCapabilityReport> {
    const result = await this.send({ type: "get-capabilities" });
    if (result.type !== "capabilities") {
      throw new Error(`Expected capabilities response, received ${result.type}.`);
    }
    return result.capabilities;
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    try {
      await this.send({ type: "dispose" });
    } finally {
      this.disposed = true;
      this.transport.dispose();
    }
  }

  private async send(command: FirmwareSimulationCommand): Promise<FirmwareSimulationResult> {
    this.assertActive();
    const request: FirmwareSimulationRequest = {
      protocolVersion: FIRMWARE_SIMULATION_PROTOCOL_VERSION,
      kind: "request",
      requestId: this.nextRequestId,
      command
    };
    this.nextRequestId += 1;
    const response = await this.transport.request(request);
    if (!response.ok) {
      const error = new Error(response.error.message);
      error.name = response.error.name;
      if (response.error.code) Object.assign(error, { code: response.error.code });
      throw error;
    }
    return response.result;
  }

  private expectSnapshot(result: FirmwareSimulationResult): FirmwareCircuitRuntimeSnapshot {
    if (result.type !== "snapshot") {
      throw new Error(`Expected snapshot response, received ${result.type}.`);
    }
    return result.snapshot;
  }

  private assertActive(): void {
    if (this.disposed) throw new Error("Firmware simulation client has been disposed.");
  }
}

export async function createFirmwareSimulationClient(
  config: FirmwareSimulationSessionConfig,
  options: FirmwareSimulationClientOptions = {}
): Promise<FirmwareSimulationClient> {
  const prepared = await prepareFirmwareSimulationSession(config);
  let transport = options.transport;
  let workerFallbackReason: string | undefined;

  if (!transport && !options.forceMainThread && (options.workerFactory || typeof Worker !== "undefined")) {
    try {
      transport = new WorkerFirmwareSimulationTransport(
        (options.workerFactory ?? createBundledFirmwareSimulationWorker)()
      );
    } catch (error) {
      workerFallbackReason = error instanceof Error ? error.message : String(error);
    }
  }
  transport ??= new MainThreadFirmwareSimulationTransport();

  const client = new FirmwareSimulationClient(transport, workerFallbackReason);
  try {
    await client.initialize(prepared);
    return client;
  } catch (error) {
    transport.dispose();
    if (!options.transport && transport.kind === "worker") {
      const fallbackTransport = new MainThreadFirmwareSimulationTransport();
      const fallback = new FirmwareSimulationClient(
        fallbackTransport,
        error instanceof Error ? error.message : String(error)
      );
      try {
        await fallback.initialize(prepared);
        return fallback;
      } catch (fallbackError) {
        fallbackTransport.dispose();
        throw fallbackError;
      }
    }
    throw error;
  }
}
