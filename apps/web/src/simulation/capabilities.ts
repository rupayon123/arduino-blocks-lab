import {
  SIMULATION_PROTOCOL_VERSION,
  type SimulationCapabilityReport,
  type SimulationIsolation
} from "./protocol";

export const MINIMUM_EXECUTION_QUANTUM_US = 1;
export const STEP_EXECUTION_QUANTUM_US = 1_000;
export const MINIMUM_SIMULATION_SPEED = 0.1;
export const MAXIMUM_SIMULATION_SPEED = 16;

export function createBehavioralCapabilityReport(isolation: SimulationIsolation): SimulationCapabilityReport {
  return {
    protocolVersion: SIMULATION_PROTOCOL_VERSION,
    backend: "behavioral-ir-v1",
    isolation,
    deterministic: true,
    virtualTimeUnit: "microsecond",
    minimumExecutionQuantumUs: MINIMUM_EXECUTION_QUANTUM_US,
    stepQuantumUs: STEP_EXECUTION_QUANTUM_US,
    speedRange: {
      minimum: MINIMUM_SIMULATION_SPEED,
      maximum: MAXIMUM_SIMULATION_SPEED
    },
    supports: {
      scheduledInputs: true,
      seededTrace: true,
      runPauseStepReset: true,
      serialSnapshots: true,
      pinSnapshots: true,
      componentSnapshots: true,
      compiledHex: false
    },
    fidelity: {
      digitalIo: "behavioral",
      analogIo: "behavioral",
      timing: "partial",
      serial: "behavioral",
      componentModels: "partial",
      compiledFirmware: "unsupported",
      interrupts: "unsupported",
      electricalPhysics: "unsupported"
    },
    limitations: [
      "This backend executes the block program's behavioral IR, not compiled AVR firmware.",
      "Virtual time is monotonic and deterministic, but behavioral delay execution has one-millisecond resolution.",
      "Serial event timestamps identify deterministic scheduler boundaries, not individual CPU cycles.",
      "Component models expose learning-oriented behavior and do not model voltage, current, contention, or damage.",
      "Interrupts, register-level peripherals, and cycle-accurate timing require the separate compiled AVR backend."
    ]
  };
}
