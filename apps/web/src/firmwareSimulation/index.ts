export { MAX_FIRMWARE_SIMULATION_ADVANCE_US } from "./capabilities";
export {
  FirmwareSimulationClient,
  createFirmwareSimulationClient,
  type FirmwareSimulationClientOptions
} from "./client";
export type {
  FirmwareCircuitRuntimeSnapshot,
  FirmwareSimulationCapabilityReport,
  FirmwareSimulationIsolation,
  FirmwareSimulationPinTransition,
  FirmwareSimulationSerialEvent,
  FirmwareSimulationSessionConfig
} from "./protocol";
