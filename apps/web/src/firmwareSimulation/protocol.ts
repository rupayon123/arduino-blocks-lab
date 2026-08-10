import type { PinValue, ProjectDocument } from "@abl/block-schema";
import type { FirmwarePinMode } from "@abl/avr-simulator";
import type { CircuitRuntimeSnapshot } from "../circuitRuntime";
import type { FirmwareArtifact } from "../compilerAdapter";

export const FIRMWARE_SIMULATION_PROTOCOL_VERSION = 1 as const;

export type FirmwareSimulationIsolation = "worker" | "main-thread";

export type FirmwareSimulationSessionConfig = {
  project: ProjectDocument;
  artifact: FirmwareArtifact;
};

export type PreparedFirmwareSimulationSessionConfig = FirmwareSimulationSessionConfig & {
  expectedSourceHash: string;
};

export type FirmwareSimulationSerialEvent = {
  sequence: number;
  cycle: number;
  atUs: number;
  text: string;
};

export type FirmwareSimulationPinTransition = {
  sequence: number;
  pin: string;
  cycle: number;
  atUs: number;
  value: boolean;
};

export type FirmwareSimulationCapabilityReport = {
  protocolVersion: typeof FIRMWARE_SIMULATION_PROTOCOL_VERSION;
  backend: "avr8js-uno-v1";
  boardId: "arduino-uno";
  fqbn: "arduino:avr:uno";
  mcu: "atmega328p";
  clockHz: 16_000_000;
  isolation: FirmwareSimulationIsolation;
  deterministic: true;
  virtualTimeUnit: "microsecond";
  maximumAdvanceUs: number;
  supports: {
    compiledIntelHex: true;
    runPauseReset: true;
    scheduledDigitalInputs: true;
    scheduledAnalogInputs: true;
    timestampedSketchSerial: true;
    pinSnapshots: true;
    componentOutputMapping: "gpio-and-adc";
  };
  fidelity: {
    cpu: "instruction-level";
    digitalIo: "peripheral-model";
    analogInput: "adc-model";
    serial: "usart0-model";
    componentModels: "selected-protocol-models";
    electricalPhysics: "unsupported";
  };
  limitations: readonly string[];
};

export type FirmwareCircuitRuntimeSnapshot = CircuitRuntimeSnapshot & {
  cycles: number;
  virtualTimeUs: number;
  pinModes: Record<string, FirmwarePinMode>;
  serialEvents: FirmwareSimulationSerialEvent[];
  pinTransitions: FirmwareSimulationPinTransition[];
  partialSerialLine: string;
  droppedEvents: number;
  capabilities: FirmwareSimulationCapabilityReport;
};

export type FirmwareSimulationCommand =
  | { type: "initialize"; config: PreparedFirmwareSimulationSessionConfig }
  | { type: "run" }
  | { type: "pause" }
  | { type: "advance"; durationUs: number }
  | { type: "reset" }
  | { type: "schedule-digital-input"; atUs: number; pin: string; value: boolean }
  | { type: "schedule-analog-input"; atUs: number; pin: string; value: number }
  | { type: "set-ultrasonic-distance"; componentId: string; distanceCm: number }
  | { type: "set-dht-reading"; componentId: string; humidity?: number; temperatureC?: number }
  | { type: "get-snapshot" }
  | { type: "get-capabilities" }
  | { type: "dispose" };

export type FirmwareSimulationRequest = {
  protocolVersion: typeof FIRMWARE_SIMULATION_PROTOCOL_VERSION;
  kind: "request";
  requestId: number;
  command: FirmwareSimulationCommand;
};

export type FirmwareSimulationResult =
  | { type: "snapshot"; snapshot: FirmwareCircuitRuntimeSnapshot }
  | { type: "capabilities"; capabilities: FirmwareSimulationCapabilityReport }
  | { type: "disposed" };

export type FirmwareSimulationResponse =
  | {
      protocolVersion: typeof FIRMWARE_SIMULATION_PROTOCOL_VERSION;
      kind: "response";
      requestId: number;
      ok: true;
      result: FirmwareSimulationResult;
    }
  | {
      protocolVersion: typeof FIRMWARE_SIMULATION_PROTOCOL_VERSION;
      kind: "response";
      requestId: number;
      ok: false;
      error: {
        name: string;
        message: string;
        code?: string;
      };
    };

export function isFirmwareSimulationResponse(value: unknown): value is FirmwareSimulationResponse {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<FirmwareSimulationResponse>;
  return (
    candidate.protocolVersion === FIRMWARE_SIMULATION_PROTOCOL_VERSION &&
    candidate.kind === "response" &&
    typeof candidate.requestId === "number" &&
    typeof candidate.ok === "boolean"
  );
}

export function asDigitalInputValue(value: PinValue): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return ["1", "true", "high", "on"].includes(value.trim().toLowerCase());
}
