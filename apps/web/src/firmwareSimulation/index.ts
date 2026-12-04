export { MAX_FIRMWARE_SIMULATION_ADVANCE_US } from "./capabilities";
export {
  FirmwareSimulationClient,
  createFirmwareSimulationClient,
  type FirmwareSimulationClientOptions
} from "./client";
export type {
  FirmwareAdcCondition,
  FirmwareCircuitRuntimeSnapshot,
  FirmwareEdgeCondition,
  FirmwareSimulationCapabilityReport,
  FirmwareSimulationIsolation,
  FirmwareSimulationPinTransition,
  FirmwareSimulationSerialEvent,
  FirmwareSimulationSessionConfig
} from "./protocol";
