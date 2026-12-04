import type { PinValue, ProjectDocument } from "@abl/block-schema";
import type { DhtResponseFrame, FirmwareAdcReading, FirmwarePinMode, FirmwareTwiEvent, HcSr04Measurement, PendingButtonPulse, UnoFirmwareSnapshot } from "@abl/avr-simulator";
import type { CircuitRuntimeSnapshot } from "../circuitRuntime";
import type { FirmwareArtifact } from "../compilerAdapter";
import type { DividerAdjustment, DividerReading } from "../electricalSafety";

export const FIRMWARE_SIMULATION_PROTOCOL_VERSION = 1 as const;
export const DEFAULT_FIRMWARE_STEP_US = 1_000;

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

export const FIRMWARE_EDGE_SEARCH_LIMIT_US = 4_000_000;
export const FIRMWARE_ADC_SEARCH_LIMIT_US = FIRMWARE_EDGE_SEARCH_LIMIT_US;
export const FIRMWARE_SERIAL_SEARCH_LIMIT_US = FIRMWARE_EDGE_SEARCH_LIMIT_US;
export const FIRMWARE_BUTTON_PULSE_LEAD_US = 50_000;

export type FirmwareEdgeCondition = Pick<FirmwareSimulationPinTransition, "pin" | "value">;
export type FirmwareEdgeRunStatus = FirmwareEdgeCondition & (
  { status: "waiting" | "timeout" } | { status: "matched"; atUs: number }
);
export type FirmwareDividerAdjustment = DividerAdjustment;
export type FirmwareDividerSnapshot = DividerReading;

export type FirmwareAdcCondition = { pin: string; value: number };
export type FirmwareAdcRunStatus = FirmwareAdcCondition & (
  { status: "waiting" | "timeout" } | { status: "matched"; atUs: number }
);
export type FirmwareSerialRunStatus = { text: string } & (
  { status: "waiting" | "timeout" } | { status: "matched"; atUs: number; cycle: number }
);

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

export type ServoCommandChange = {
  pin: string;
  cycle: number;
  atUs: number;
  angle: number;
  pulseWidthUs: number;
};

export type ServoCommandHistory = { changes: readonly ServoCommandChange[]; truncated: boolean };

export type FirmwareCircuitRuntimeSnapshot = CircuitRuntimeSnapshot & {
  cycles: number;
  virtualTimeUs: number;
  pinModes: Record<string, FirmwarePinMode>;
  adcReadings?: FirmwareAdcReading[];
  voltageDividers?: FirmwareDividerSnapshot[];
  adcChanges?: UnoFirmwareSnapshot["adcChanges"];
  serialEvents: FirmwareSimulationSerialEvent[];
  pinTransitions: FirmwareSimulationPinTransition[];
  truncatedPinHistories?: string[];
  edgeRun?: FirmwareEdgeRunStatus;
  adcRun?: FirmwareAdcRunStatus;
  serialRun?: FirmwareSerialRunStatus;
  buttonPulses?: PendingButtonPulse[];
  analogSteps?: UnoFirmwareSnapshot["analogSteps"];
  servoCommandHistory?: Record<string, ServoCommandHistory>;
  ultrasonicMeasurements?: Record<string, HcSr04Measurement>;
  ultrasonicEchoSkips?: string[];
  dhtResponseFrames?: Record<string, DhtResponseFrame>;
  dhtChecksumFaults?: string[];
  i2cCapture?: { events: readonly FirmwareTwiEvent[]; droppedEvents: number };
  lcdAddresses?: Record<string, { configured: number; device: number }>;
  partialSerialLine: string;
  serialReceiver?: UnoFirmwareSnapshot["serialReceiver"];
  droppedEvents: number;
  capabilities: FirmwareSimulationCapabilityReport;
};

export type FirmwareSimulationCommand =
  | { type: "initialize"; config: PreparedFirmwareSimulationSessionConfig }
  | { type: "run" }
  | { type: "run-to-edge"; condition: FirmwareEdgeCondition }
  | { type: "run-to-adc"; condition: FirmwareAdcCondition }
  | { type: "run-to-serial"; text: string }
  | { type: "queue-serial-text"; text: string }
  | { type: "pause" }
  | { type: "advance"; durationUs: number }
  | { type: "reset" }
  | { type: "schedule-button-pulse"; pin: string; durationMs: number }
  | { type: "schedule-analog-step"; pin: string; value: number; delayMs: number }
  | { type: "set-divider-resistance"; adjustment: FirmwareDividerAdjustment }
  | { type: "schedule-digital-input"; atUs: number; pin: string; value: boolean }
  | { type: "schedule-analog-input"; atUs: number; pin: string; value: number }
  | { type: "set-ultrasonic-distance"; componentId: string; distanceCm: number }
  | { type: "set-ultrasonic-echo"; componentId: string; enabled: boolean }
  | { type: "set-ultrasonic-skip-next-echo"; componentId: string; queued: boolean }
  | { type: "set-dht-reading"; componentId: string; humidity?: number; temperatureC?: number }
  | { type: "set-dht-checksum-fault"; componentId: string; queued: boolean }
  | { type: "restart-with-lcd-address"; componentId: string; address: number }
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
