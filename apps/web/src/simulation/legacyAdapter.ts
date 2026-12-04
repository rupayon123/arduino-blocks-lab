import type { SimulationState } from "@abl/block-schema";
import type { CircuitRuntimeSnapshot } from "../circuitRuntime";
import type { SimulationSnapshot } from "./protocol";

/** Temporary bridge while App moves from the synchronous runtime to the worker client. */
export function toCircuitRuntimeSnapshot(snapshot: SimulationSnapshot): CircuitRuntimeSnapshot {
  return {
    pinValues: { ...snapshot.pins },
    pinOutputs: { ...snapshot.pinOutputs },
    ...(snapshot.supplyVoltagesByNet ? { supplyVoltagesByNet: { ...snapshot.supplyVoltagesByNet } } : {}),
    quickDividers: structuredClone(snapshot.quickDividers),
    componentState: Object.fromEntries(
      Object.entries(snapshot.components).map(([componentId, state]) => [componentId, { ...state }])
    ),
    serialLog: snapshot.serial.slice(-160).map((event) => event.text),
    running: snapshot.running,
    stepIndex: snapshot.stepIndex,
    delayRemainingMs: snapshot.delayRemainingMs,
    halted: snapshot.halted,
    warnings: [...snapshot.warnings]
  };
}

export function toPersistedSimulationState(snapshot: SimulationSnapshot): SimulationState {
  const legacy = toCircuitRuntimeSnapshot(snapshot);
  return {
    pinValues: legacy.pinValues,
    componentState: legacy.componentState,
    serialLog: legacy.serialLog,
    running: legacy.running,
    stepIndex: legacy.stepIndex,
    delayRemainingMs: legacy.delayRemainingMs
  };
}
