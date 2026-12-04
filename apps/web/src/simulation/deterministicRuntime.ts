import type { PinValue, SimulationState } from "@abl/block-schema";
import { createCircuitRuntime, type CircuitRuntimeController, type CircuitRuntimeSnapshot } from "../circuitRuntime";
import type { DividerAdjustment, DividerResistance } from "../electricalSafety";
import {
  MAXIMUM_SIMULATION_SPEED,
  MINIMUM_SIMULATION_SPEED,
  STEP_EXECUTION_QUANTUM_US,
  createBehavioralCapabilityReport
} from "./capabilities";
import type {
  ScheduledSimulationInput,
  SimulationCapabilityReport,
  SimulationInputTarget,
  SimulationIsolation,
  SimulationLifecycle,
  SimulationSerialEvent,
  SimulationSessionConfig,
  SimulationSnapshot,
  SimulationTrace,
  SimulationTraceEvent
} from "./protocol";

const DEFAULT_MAX_OPERATIONS = 220;
const MAX_OPERATIONS_PER_ADVANCE = 100_000;
const MAX_REAL_DELTA_US = 3_600_000_000;
const MAX_SERIAL_EVENTS = 1_000;
const MAX_TRACE_EVENTS = 2_048;
const DEFAULT_TRACE_SEED = 0x41_42_4c_31;

type ScheduledDividerChange = { atUs: number; sequence: number; adjustment: DividerResistance };
type ScheduledChange = ScheduledSimulationInput | ScheduledDividerChange;

function normalizeSeed(seed: number | undefined): number {
  if (seed === undefined || !Number.isFinite(seed)) return DEFAULT_TRACE_SEED;
  return Math.trunc(seed) >>> 0;
}

function normalizeSpeed(speed: number | undefined): { speed: number; permille: number } {
  const requested = speed ?? 1;
  if (!Number.isFinite(requested) || requested < MINIMUM_SIMULATION_SPEED || requested > MAXIMUM_SIMULATION_SPEED) {
    throw new RangeError(
      `Simulation speed must be between ${MINIMUM_SIMULATION_SPEED} and ${MAXIMUM_SIMULATION_SPEED}.`
    );
  }
  const permille = Math.round(requested * 1_000);
  return { speed: permille / 1_000, permille };
}

function normalizeNonNegativeInteger(value: number, label: string, maximum = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(value) || value > maximum) {
    throw new RangeError(`${label} must be a non-negative safe integer no greater than ${maximum}.`);
  }
  return value;
}

function normalizeOperationBudget(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_OPERATIONS;
  return normalizeNonNegativeInteger(value, "maxOperations", MAX_OPERATIONS_PER_ADVANCE);
}

function cloneComponentState(
  state: Record<string, Record<string, PinValue>>
): Record<string, Record<string, PinValue>> {
  return Object.fromEntries(Object.entries(state).map(([componentId, values]) => [componentId, { ...values }]));
}

function cloneTarget(target: SimulationInputTarget): SimulationInputTarget {
  return target.kind === "pin"
    ? { kind: "pin", pin: target.pin }
    : { kind: "component", componentId: target.componentId, key: target.key };
}

function cloneScheduledInput(input: ScheduledSimulationInput): ScheduledSimulationInput {
  return {
    ...input,
    target: cloneTarget(input.target)
  };
}

function cloneTraceDetail(detail: Record<string, unknown>): Record<string, unknown> {
  return structuredClone(detail);
}

function canonicalize(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, child]) => [key, canonicalize(child)])
    );
  }
  return String(value);
}

function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function fnv1a(source: string): string {
  let hash = 0x81_1c_9d_c5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01_00_01_93);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function validateTarget(target: SimulationInputTarget): void {
  if (target.kind === "pin") {
    if (!target.pin.trim()) throw new Error("Scheduled pin input requires a pin name.");
    return;
  }
  if (!target.componentId.trim() || !target.key.trim()) {
    throw new Error("Scheduled component input requires a component id and state key.");
  }
}

function serialOverlap(previous: string[], next: string[]): number {
  const maximum = Math.min(previous.length, next.length);
  for (let length = maximum; length >= 0; length -= 1) {
    let matches = true;
    for (let index = 0; index < length; index += 1) {
      if (previous[previous.length - length + index] !== next[index]) {
        matches = false;
        break;
      }
    }
    if (matches) return length;
  }
  return 0;
}

/**
 * Deterministic scheduler for the learning-oriented circuit runtime.
 *
 * No wall clock is read here. The caller advances time explicitly, which makes
 * worker execution, tests, replay, and a future native shell share one contract.
 */
export class DeterministicSimulationRuntime {
  private readonly runtime: CircuitRuntimeController;
  private readonly capabilities: SimulationCapabilityReport;
  private readonly seed: number;
  private rawSnapshot: CircuitRuntimeSnapshot;
  private lifecycle: SimulationLifecycle = "ready";
  private virtualTimeUs = 0;
  private speed: number;
  private speedPermille: number;
  private speedRemainder = 0;
  private nextInputSequence = 1;
  private scheduledChanges: ScheduledChange[] = [];
  private nextSerialSequence = 1;
  private serialEvents: SimulationSerialEvent[] = [];
  private previousSerialLog: string[] = [];
  private nextTraceSequence = 1;
  private traceEventCount = 0;
  private traceEvents: SimulationTraceEvent[] = [];
  private traceDigest: string;

  constructor(config: SimulationSessionConfig, isolation: SimulationIsolation) {
    const normalizedSpeed = normalizeSpeed(config.initialSpeed);
    this.speed = normalizedSpeed.speed;
    this.speedPermille = normalizedSpeed.permille;
    this.seed = normalizeSeed(config.seed);
    this.traceDigest = fnv1a(`arduino-blocks-lab:${this.seed}`);
    this.capabilities = createBehavioralCapabilityReport(isolation);
    this.runtime = createCircuitRuntime(config);
    this.rawSnapshot = this.runtime.getSnapshot();
    this.captureSerial(this.rawSnapshot.serialLog, 0);
    this.appendTrace("initialized", {
      backend: this.capabilities.backend,
      componentCount: config.project.components.length,
      projectDigest: fnv1a(
        stableStringify({
          components: config.project.components,
          connections: config.project.connections ?? config.project.pinAssignments ?? [],
          program: config.project.program
        })
      ),
      programStepCount: config.project.program.length,
      seed: this.seed,
      speed: this.speed
    });
  }

  run(realDeltaUs = 0, maxOperations?: number): SimulationSnapshot {
    this.assertActive();
    normalizeNonNegativeInteger(realDeltaUs, "realDeltaUs", MAX_REAL_DELTA_US);
    const operationBudget = normalizeOperationBudget(maxOperations);
    if (this.lifecycle !== "halted") {
      this.lifecycle = "running";
    }
    this.appendTrace("run", { realDeltaUs, maxOperations: operationBudget });
    if (realDeltaUs > 0 && this.lifecycle === "running") {
      this.advance(realDeltaUs, operationBudget);
    }
    return this.getSnapshot();
  }

  advance(realDeltaUs: number, maxOperations?: number): SimulationSnapshot {
    this.assertActive();
    const normalizedDelta = normalizeNonNegativeInteger(realDeltaUs, "realDeltaUs", MAX_REAL_DELTA_US);
    const operationBudget = normalizeOperationBudget(maxOperations);

    if (this.lifecycle !== "running") {
      this.appendTrace("advance-ignored", {
        lifecycle: this.lifecycle,
        realDeltaUs: normalizedDelta
      });
      return this.getSnapshot();
    }

    const scaledNumerator = normalizedDelta * this.speedPermille + this.speedRemainder;
    const virtualDeltaUs = Math.floor(scaledNumerator / 1_000);
    this.speedRemainder = scaledNumerator % 1_000;
    this.appendTrace("advance", {
      maxOperations: operationBudget,
      realDeltaUs: normalizedDelta,
      speed: this.speed,
      virtualDeltaUs
    });
    this.advanceVirtualTime(virtualDeltaUs, operationBudget, false);
    return this.getSnapshot();
  }

  pause(): SimulationSnapshot {
    this.assertActive();
    this.runtime.pause();
    this.rawSnapshot = this.runtime.getSnapshot();
    this.lifecycle = this.rawSnapshot.halted ? "halted" : "paused";
    this.appendTrace("pause", { lifecycle: this.lifecycle });
    return this.getSnapshot();
  }

  step(): SimulationSnapshot {
    this.assertActive();
    if (this.lifecycle === "halted") {
      this.appendTrace("step-ignored", { lifecycle: this.lifecycle });
      return this.getSnapshot();
    }

    this.appendTrace("step", { quantumUs: STEP_EXECUTION_QUANTUM_US });
    this.advanceVirtualTime(STEP_EXECUTION_QUANTUM_US, 1, true);
    this.runtime.pause();
    this.rawSnapshot = this.runtime.getSnapshot();
    this.lifecycle = this.rawSnapshot.halted ? "halted" : "paused";
    return this.getSnapshot();
  }

  finishWait(): SimulationSnapshot {
    this.assertActive();
    if (this.lifecycle !== "paused" || this.rawSnapshot.delayRemainingMs <= 0) return this.getSnapshot();

    const durationUs = Math.max(1, Math.round(this.rawSnapshot.delayRemainingMs * 1_000));
    this.appendTrace("finish-wait", { durationUs });
    this.advanceVirtualTime(durationUs, 1, true, true);
    this.runtime.pause();
    this.rawSnapshot = this.runtime.getSnapshot();
    return this.getSnapshot();
  }

  reset(state?: SimulationState): SimulationSnapshot {
    this.assertActive();
    this.runtime.reset(state);
    this.rawSnapshot = this.runtime.getSnapshot();
    this.lifecycle = "ready";
    this.virtualTimeUs = 0;
    this.speedRemainder = 0;
    this.scheduledChanges = [];
    this.serialEvents = [];
    this.nextSerialSequence = 1;
    this.previousSerialLog = [];
    this.captureSerial(this.rawSnapshot.serialLog, this.virtualTimeUs);
    this.appendTrace("reset", {
      restoredComponentCount: Object.keys(state?.componentState ?? {}).length,
      restoredPinCount: Object.keys(state?.pinValues ?? {}).length
    });
    return this.getSnapshot();
  }

  setDividerResistance({ delayMs = 0, ...adjustment }: DividerAdjustment): SimulationSnapshot {
    this.assertActive();
    const delay = normalizeNonNegativeInteger(delayMs, "delayMs");
    const atUs = normalizeNonNegativeInteger(this.virtualTimeUs + delay * 1_000, "divider change time");
    this.runtime.validateDividerResistance(adjustment);
    this.scheduledChanges = this.scheduledChanges.filter(change =>
      !("adjustment" in change) || change.adjustment.pin !== adjustment.pin);
    if (delay === 0) {
      this.applyDividerChange(adjustment);
    } else {
      this.enqueueChange({ atUs, sequence: this.nextInputSequence++, adjustment });
      this.appendTrace("divider-resistance-scheduled", { ...adjustment, atUs });
    }
    return this.getSnapshot();
  }

  private applyDividerChange(adjustment: DividerResistance) {
    this.runtime.setDividerResistance(adjustment);
    this.rawSnapshot = this.runtime.getSnapshot();
    this.appendTrace("divider-resistance-changed", adjustment);
  }

  private enqueueChange(change: ScheduledChange) {
    this.scheduledChanges.push(change);
    this.scheduledChanges.sort((left, right) => left.atUs - right.atUs || left.sequence - right.sequence);
  }

  setSpeed(requestedSpeed: number): SimulationSnapshot {
    this.assertActive();
    const normalized = normalizeSpeed(requestedSpeed);
    this.speed = normalized.speed;
    this.speedPermille = normalized.permille;
    this.speedRemainder = 0;
    this.appendTrace("speed-changed", { speed: this.speed });
    return this.getSnapshot();
  }

  scheduleInput(atUs: number, target: SimulationInputTarget, value: PinValue): ScheduledSimulationInput {
    this.assertActive();
    const requestedAtUs = normalizeNonNegativeInteger(atUs, "atUs");
    validateTarget(target);
    const sequence = this.nextInputSequence;
    this.nextInputSequence += 1;
    const input: ScheduledSimulationInput = {
      id: `input-${sequence}`,
      sequence,
      requestedAtUs,
      atUs: Math.max(requestedAtUs, this.virtualTimeUs),
      target: cloneTarget(target),
      value
    };
    this.enqueueChange(input);
    this.appendTrace("input-scheduled", {
      atUs: input.atUs,
      id: input.id,
      requestedAtUs,
      target: input.target,
      value
    });
    this.applyDueInputs(this.virtualTimeUs);
    return cloneScheduledInput(input);
  }

  cancelInput(inputId: string): boolean {
    this.assertActive();
    const index = this.scheduledChanges.findIndex((input) => "id" in input && input.id === inputId);
    const cancelled = index >= 0;
    if (cancelled) {
      this.scheduledChanges.splice(index, 1);
    }
    this.appendTrace("input-cancelled", { cancelled, inputId });
    return cancelled;
  }

  getCapabilities(): SimulationCapabilityReport {
    return structuredClone(this.capabilities);
  }

  getSnapshot(): SimulationSnapshot {
    const queuedDividers = new Map(this.scheduledChanges.flatMap(change => {
      if (!("adjustment" in change)) return [];
      const { pin, upperOhms, lowerOhms } = change.adjustment;
      return [[pin, { upperOhms, lowerOhms, atUs: change.atUs }] as const];
    }));
    const quickDividers = Object.fromEntries(Object.entries(this.rawSnapshot.quickDividers ?? {}).map(([id, divider]) => {
      const queued = queuedDividers.get(divider.pin);
      return [id, { ...divider, ...(queued && { queued }) }];
    }));
    return {
      lifecycle: this.lifecycle,
      running: this.lifecycle === "running",
      virtualTimeUs: this.virtualTimeUs,
      speed: this.speed,
      pins: { ...this.rawSnapshot.pinValues },
      pinOutputs: { ...this.rawSnapshot.pinOutputs },
      ...(this.rawSnapshot.supplyVoltagesByNet ? { supplyVoltagesByNet: { ...this.rawSnapshot.supplyVoltagesByNet } } : {}),
      quickDividers,
      components: cloneComponentState(this.rawSnapshot.componentState),
      serial: this.serialEvents.map((event) => ({ ...event })),
      pendingInputs: this.scheduledChanges.filter(change => "id" in change).map(cloneScheduledInput),
      stepIndex: this.rawSnapshot.stepIndex,
      delayRemainingMs: this.rawSnapshot.delayRemainingMs,
      halted: this.rawSnapshot.halted,
      warnings: [...this.rawSnapshot.warnings],
      trace: {
        seed: this.seed,
        digest: this.traceDigest,
        eventCount: this.traceEventCount,
        truncated: this.traceEventCount > this.traceEvents.length
      },
      capabilities: this.getCapabilities()
    };
  }

  getTrace(): SimulationTrace {
    return {
      seed: this.seed,
      digest: this.traceDigest,
      eventCount: this.traceEventCount,
      truncated: this.traceEventCount > this.traceEvents.length,
      events: this.traceEvents.map((event) => ({
        ...event,
        detail: cloneTraceDetail(event.detail)
      }))
    };
  }

  dispose(): SimulationSnapshot {
    if (this.lifecycle !== "disposed") {
      this.runtime.pause();
      this.scheduledChanges = [];
      this.lifecycle = "disposed";
      this.rawSnapshot = this.runtime.getSnapshot();
      this.appendTrace("disposed", {});
    }
    return this.getSnapshot();
  }

  private advanceVirtualTime(virtualDeltaUs: number, maxOperations: number, forceExecution: boolean, waitOnly = false): void {
    const targetTimeUs = this.virtualTimeUs + virtualDeltaUs;
    if (!Number.isSafeInteger(targetTimeUs)) {
      throw new RangeError("Virtual simulation time exceeded the safe integer range.");
    }

    let operationsRemaining = maxOperations;
    const advanceSegment = (atUs: number) => {
      // A scheduled input splits a wait into segments. Each segment can consume
      // delay time once, and no segment may execute the next program block.
      const budget = waitOnly ? Number(this.rawSnapshot.delayRemainingMs > 0) : operationsRemaining;
      const finishAtBoundary = waitOnly && atUs === targetTimeUs;
      operationsRemaining = this.executeSegment(atUs, budget, forceExecution, finishAtBoundary);
    };
    this.applyDueInputs(this.virtualTimeUs);

    while (this.scheduledChanges[0] && this.scheduledChanges[0].atUs <= targetTimeUs) {
      const nextInputTime = this.scheduledChanges[0].atUs;
      advanceSegment(nextInputTime);
      this.virtualTimeUs = nextInputTime;
      this.applyDueInputs(nextInputTime);
    }

    advanceSegment(targetTimeUs);
    this.virtualTimeUs = targetTimeUs;
    this.applyDueInputs(targetTimeUs);

    this.appendTrace("scheduler-boundary", {
      lifecycle: this.lifecycle,
      operationsRemaining,
      virtualTimeUs: this.virtualTimeUs
    });
  }

  private executeSegment(targetTimeUs: number, operationsRemaining: number, forceExecution: boolean, finishAtBoundary: boolean): number {
    const deltaUs = targetTimeUs - this.virtualTimeUs;
    const canExecute =
      deltaUs > 0 && operationsRemaining > 0 && (forceExecution || this.lifecycle === "running") && this.lifecycle !== "halted";
    if (!canExecute) return operationsRemaining;

    const previousStepIndex = this.rawSnapshot.stepIndex;
    // Subtracting fractional milliseconds across segments can leave a rounding
    // residue at the final microsecond. The last wait segment consumes it.
    const elapsedMs = finishAtBoundary ? Math.max(deltaUs / 1_000, this.rawSnapshot.delayRemainingMs) : deltaUs / 1_000;
    this.rawSnapshot = this.runtime.run(operationsRemaining, elapsedMs);
    const operationsUsed = Math.max(0, this.rawSnapshot.stepIndex - previousStepIndex);
    const serialAdded = this.captureSerial(this.rawSnapshot.serialLog, targetTimeUs);
    this.appendTraceAt(targetTimeUs, "runtime-advanced", {
      components: this.rawSnapshot.componentState,
      delayRemainingMs: this.rawSnapshot.delayRemainingMs,
      fromUs: this.virtualTimeUs,
      halted: this.rawSnapshot.halted ?? null,
      operationsUsed,
      pins: this.rawSnapshot.pinValues,
      serialAdded,
      stepIndex: this.rawSnapshot.stepIndex,
      toUs: targetTimeUs
    });

    if (this.rawSnapshot.halted) {
      this.lifecycle = "halted";
    }
    return Math.max(0, operationsRemaining - operationsUsed);
  }

  private applyDueInputs(limitUs: number): void {
    while (this.scheduledChanges[0] && this.scheduledChanges[0].atUs <= limitUs) {
      const input = this.scheduledChanges.shift();
      if (!input) break;
      if ("adjustment" in input) {
        this.applyDividerChange(input.adjustment);
        continue;
      }
      if (input.target.kind === "pin") {
        this.runtime.setInput(input.target.pin, input.value);
      } else {
        this.runtime.setComponentState(input.target.componentId, input.target.key, input.value);
      }
      this.rawSnapshot = this.runtime.getSnapshot();
      this.appendTraceAt(input.atUs, "input-applied", {
        id: input.id,
        target: input.target,
        value: input.value
      });
    }
  }

  private captureSerial(nextLog: string[], atUs: number): number {
    const overlap = serialOverlap(this.previousSerialLog, nextLog);
    const added = nextLog.slice(overlap);
    for (const text of added) {
      this.serialEvents.push({
        sequence: this.nextSerialSequence,
        atUs,
        text
      });
      this.nextSerialSequence += 1;
    }
    if (this.serialEvents.length > MAX_SERIAL_EVENTS) {
      this.serialEvents.splice(0, this.serialEvents.length - MAX_SERIAL_EVENTS);
    }
    this.previousSerialLog = [...nextLog];
    return added.length;
  }

  private appendTrace(kind: string, detail: Record<string, unknown>): void {
    this.appendTraceAt(this.virtualTimeUs, kind, detail);
  }

  private appendTraceAt(atUs: number, kind: string, detail: Record<string, unknown>): void {
    const sequence = this.nextTraceSequence;
    const canonicalEvent = { atUs, detail, kind, sequence };
    const digest = fnv1a(`${this.traceDigest}|${stableStringify(canonicalEvent)}`);
    const event: SimulationTraceEvent = {
      sequence,
      atUs,
      kind,
      detail: cloneTraceDetail(detail),
      digest
    };
    this.traceDigest = digest;
    this.nextTraceSequence += 1;
    this.traceEventCount += 1;
    this.traceEvents.push(event);
    if (this.traceEvents.length > MAX_TRACE_EVENTS) {
      this.traceEvents.splice(0, this.traceEvents.length - MAX_TRACE_EVENTS);
    }
  }

  private assertActive(): void {
    if (this.lifecycle === "disposed") {
      throw new Error("Simulation runtime has been disposed.");
    }
  }
}
