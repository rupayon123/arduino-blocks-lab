import type { PinValue, SimulationState } from "@abl/block-schema";
import type { CircuitRuntimeConfig, CircuitRuntimeSnapshot } from "../circuitRuntime";
import type { DividerAdjustment } from "../electricalSafety";

export const SIMULATION_PROTOCOL_VERSION = 1 as const;

export type SimulationIsolation = "worker" | "main-thread";
export type SimulationLifecycle = "ready" | "running" | "paused" | "halted" | "disposed";
export type FidelityLevel = "full" | "behavioral" | "partial" | "unsupported";

export type SimulationFidelity = {
  digitalIo: FidelityLevel;
  analogIo: FidelityLevel;
  timing: FidelityLevel;
  serial: FidelityLevel;
  componentModels: FidelityLevel;
  compiledFirmware: FidelityLevel;
  interrupts: FidelityLevel;
  electricalPhysics: FidelityLevel;
};

export type SimulationCapabilityReport = {
  protocolVersion: typeof SIMULATION_PROTOCOL_VERSION;
  backend: "behavioral-ir-v1";
  isolation: SimulationIsolation;
  deterministic: true;
  virtualTimeUnit: "microsecond";
  minimumExecutionQuantumUs: number;
  stepQuantumUs: number;
  speedRange: {
    minimum: number;
    maximum: number;
  };
  supports: {
    scheduledInputs: true;
    seededTrace: true;
    runPauseStepReset: true;
    serialSnapshots: true;
    pinSnapshots: true;
    componentSnapshots: true;
    compiledHex: false;
  };
  fidelity: SimulationFidelity;
  limitations: string[];
};

export type SimulationSessionConfig = CircuitRuntimeConfig & {
  seed?: number;
  initialSpeed?: number;
};

export type SimulationInputTarget =
  | {
      kind: "pin";
      pin: string;
    }
  | {
      kind: "component";
      componentId: string;
      key: string;
    };

export type ScheduledSimulationInput = {
  id: string;
  sequence: number;
  requestedAtUs: number;
  atUs: number;
  target: SimulationInputTarget;
  value: PinValue;
};

export type SimulationSerialEvent = {
  sequence: number;
  atUs: number;
  text: string;
};

export type SimulationTraceEvent = {
  sequence: number;
  atUs: number;
  kind: string;
  detail: Record<string, unknown>;
  digest: string;
};

export type SimulationTrace = {
  seed: number;
  digest: string;
  eventCount: number;
  truncated: boolean;
  events: SimulationTraceEvent[];
};

export type SimulationSnapshot = {
  lifecycle: SimulationLifecycle;
  running: boolean;
  virtualTimeUs: number;
  speed: number;
  pins: Record<string, PinValue>;
  pinOutputs: NonNullable<CircuitRuntimeSnapshot["pinOutputs"]>;
  supplyVoltagesByNet?: CircuitRuntimeSnapshot["supplyVoltagesByNet"];
  quickDividers?: CircuitRuntimeSnapshot["quickDividers"];
  components: Record<string, Record<string, PinValue>>;
  serial: SimulationSerialEvent[];
  pendingInputs: ScheduledSimulationInput[];
  stepIndex: number;
  delayRemainingMs: number;
  halted?: CircuitRuntimeSnapshot["halted"];
  warnings: string[];
  trace: Omit<SimulationTrace, "events">;
  capabilities: SimulationCapabilityReport;
};

export type SimulationCommand =
  | { type: "initialize"; config: SimulationSessionConfig }
  | { type: "run"; realDeltaUs?: number; maxOperations?: number }
  | { type: "advance"; realDeltaUs: number; maxOperations?: number }
  | { type: "pause" }
  | { type: "step" }
  | { type: "finish-wait" }
  | { type: "reset"; state?: SimulationState }
  | { type: "set-speed"; speed: number }
  | { type: "set-divider"; adjustment: DividerAdjustment }
  | { type: "schedule-input"; atUs: number; target: SimulationInputTarget; value: PinValue }
  | { type: "cancel-input"; inputId: string }
  | { type: "get-snapshot" }
  | { type: "get-capabilities" }
  | { type: "get-trace" }
  | { type: "dispose" };

export type SimulationRequest = {
  protocolVersion: typeof SIMULATION_PROTOCOL_VERSION;
  kind: "request";
  requestId: number;
  command: SimulationCommand;
};

export type SimulationResult =
  | { type: "snapshot"; snapshot: SimulationSnapshot }
  | { type: "scheduled-input"; input: ScheduledSimulationInput; snapshot: SimulationSnapshot }
  | { type: "cancelled-input"; cancelled: boolean; snapshot: SimulationSnapshot }
  | { type: "capabilities"; capabilities: SimulationCapabilityReport }
  | { type: "trace"; trace: SimulationTrace }
  | { type: "disposed"; snapshot: SimulationSnapshot };

export type SimulationResponse =
  | {
      protocolVersion: typeof SIMULATION_PROTOCOL_VERSION;
      kind: "response";
      requestId: number;
      ok: true;
      result: SimulationResult;
    }
  | {
      protocolVersion: typeof SIMULATION_PROTOCOL_VERSION;
      kind: "response";
      requestId: number;
      ok: false;
      error: {
        name: string;
        message: string;
      };
    };

export function isSimulationResponse(value: unknown): value is SimulationResponse {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SimulationResponse>;
  return (
    candidate.protocolVersion === SIMULATION_PROTOCOL_VERSION &&
    candidate.kind === "response" &&
    typeof candidate.requestId === "number" &&
    typeof candidate.ok === "boolean"
  );
}
