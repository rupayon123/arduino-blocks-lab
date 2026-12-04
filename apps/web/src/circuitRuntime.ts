import type { ComponentDefinition, ComponentInstance, PinValue, ProjectDocument, SimulationState } from "@abl/block-schema";
import type { ProgramStep } from "@abl/block-schema";
import { componentProgramPin } from "@abl/block-schema";
import { buzzerSignal, dhtWiringIssue, dividerJunctionVoltage, idealUnoAdcCounts, idealUnoAnalogSupplyNets, idealUnoVoltageDividerNets, lcdWiringIssue, neoPixelWiringIssue, potentiometerWiperIssue, servoSignalIssue, servoSupplyIssue, ultrasonicWiringIssue, unoAnalogPin, unoAnalogReadPin, type DividerReading, type DividerResistance } from "./electricalSafety";

export type CircuitRuntimeSnapshot = {
  pinValues: Record<string, PinValue>;
  pinOutputs?: Record<string, PinValue>;
  supplyVoltagesByNet?: Record<string, number>;
  quickDividers?: Record<string, DividerReading>;
  componentState: Record<string, Record<string, PinValue>>;
  serialLog: string[];
  running: boolean;
  stepIndex: number;
  delayRemainingMs: number;
  halted?: "done" | "blocked";
  warnings: string[];
};

type PinInput = PinValue | undefined;

type RuntimePinBinding =
  | {
      kind: "component";
      componentId: string;
      pin: string;
    }
  | { kind: "floating" };

type RuntimeFrameRoot = {
  type: "root";
  steps: ProgramStep[];
  index: number;
};

type RuntimeFrameRepeat = {
  type: "repeat";
  steps: ProgramStep[];
  index: number;
  remaining: number;
};

type RuntimeFrameWhile = {
  type: "while";
  steps: ProgramStep[];
  index: number;
  pin: string;
  expected: "HIGH" | "LOW";
  iterations: number;
  maxIterations: number;
};

type RuntimeFrame = RuntimeFrameRoot | RuntimeFrameRepeat | RuntimeFrameWhile;

export type CircuitRuntimeConfig = {
  project: Pick<ProjectDocument, "components" | "program" | "pinAssignments" | "connections" | "simulationState"> &
    Partial<Pick<ProjectDocument, "boardId" | "nets">>;
  definitions: ComponentDefinition[];
  initialState?: SimulationState;
};

export type CircuitRuntimeController = {
  run: (maxOperations?: number, elapsedMs?: number) => CircuitRuntimeSnapshot;
  step: () => CircuitRuntimeSnapshot;
  reset: (state?: SimulationState) => void;
  pause: () => void;
  setInput: (target: string, value: PinValue) => void;
  setInputs: (inputs: Record<string, PinValue>) => void;
  setComponentState: (componentId: string, key: string, value: PinValue) => void;
  setDividerResistance: (adjustment: DividerResistance) => void;
  validateDividerResistance: (adjustment: DividerResistance) => void;
  getSnapshot: () => CircuitRuntimeSnapshot;
  getPersistedState: () => SimulationState;
  isStopped: () => boolean;
};

type RuntimeState = {
  pinValues: Record<string, PinValue>;
  pinOutputs: NonNullable<CircuitRuntimeSnapshot["pinOutputs"]>;
  pinModes: Record<string, "INPUT" | "OUTPUT" | "INPUT_PULLUP">;
  componentState: Record<string, Record<string, PinValue>>;
  serialLog: string[];
  running: boolean;
  stepIndex: number;
  delayRemainingMs: number;
  warnings: string[];
  halted: undefined | "done" | "blocked";
};

const MAX_WHILE_ITERATIONS = 200;
const MAX_RUN_STEPS = 220;
const sharedRailPins = new Set(["GND", "5V", "3V3", "3.3V", "VCC", "VIN"]);

function normalizePinToken(value: unknown): string {
  if (value === undefined || value === null) return "";
  const trimmed = String(value).trim();
  if (!trimmed) return "";
  if (/^d(\d+)$/i.test(trimmed)) return trimmed.replace(/^d/i, "").toUpperCase();
  return trimmed.toUpperCase();
}

export function normalizeBehavioralPinValues(values: Record<string, PinValue> = {}): Record<string, PinValue> {
  const normalized = new Map<string, PinValue>();
  for (const [pin, value] of Object.entries(values)) {
    const key = normalizePinToken(pin);
    if (key && (pin === key || !normalized.has(key))) normalized.set(key, value);
  }
  return Object.fromEntries(normalized);
}

function normalizePinValue(value: unknown): PinValue {
  if (value === undefined || value === null) return "LOW";
  if (typeof value === "boolean") return value ? "HIGH" : "LOW";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "LOW";
    return Math.round(value);
  }
  return String(value).trim();
}

function toPinToken(value: PinInput): string {
  return normalizePinToken(value);
}

function parseBooleanish(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  const normalized = normalizePinValue(value).toString().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "high" || normalized === "on";
}

function asLogicState(value: PinValue): "HIGH" | "LOW" {
  if (typeof value === "number") return value ? "HIGH" : "LOW";
  if (typeof value === "boolean") return value ? "HIGH" : "LOW";
  const normalized = String(value).trim().toLowerCase();
  return normalized === "1" || normalized === "high" || normalized === "true" || normalized === "on" ? "HIGH" : "LOW";
}

function clampDelay(value: number): number {
  if (!Number.isFinite(value) || Number.isNaN(value)) return 0;
  return Math.max(0, Math.round(value));
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function asNumber(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isPinValue(value: unknown): value is PinValue {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function resolveConnections(project: Pick<ProjectDocument, "pinAssignments" | "connections" | "components">) {
  return project.connections && project.connections.length > 0 ? project.connections : project.pinAssignments ?? [];
}

function createPinMaps(
  project: Pick<ProjectDocument, "components" | "pinAssignments" | "connections">,
  componentInstances: ComponentInstance[]
) {
  const connections = resolveConnections(project);
  const boardToComponent = new Map<string, RuntimePinBinding>();
  const componentToBoardPins = new Map<string, Map<string, string>>();
  const warnings: string[] = [];

  for (const connection of connections) {
    const boardPin = normalizePinToken(connection.boardPin);
    const componentId = String(connection.componentId);
    const pinName = normalizePinToken(connection.pin);
    if (!boardPin || !componentId || !pinName) continue;

    const byPin = componentToBoardPins.get(componentId) ?? new Map<string, string>();
    byPin.set(pinName, boardPin);
    componentToBoardPins.set(componentId, byPin);

    const existing = boardToComponent.get(boardPin);
    if (
      existing?.kind === "component" &&
      !sharedRailPins.has(boardPin) &&
      (existing.componentId !== componentId || existing.pin !== pinName)
    ) {
      warnings.push(`Board pin ${boardPin} is connected by multiple signals.`);
    }

    boardToComponent.set(boardPin, {
      kind: "component",
      componentId,
      pin: pinName
    });
  }

  for (const component of componentInstances) {
    const byPin = componentToBoardPins.get(component.id) ?? new Map<string, string>();
    for (const [pinName, pinValue] of Object.entries(component.pins)) {
      if (!isPinValue(pinValue) || typeof pinValue === "boolean") continue;
      const boardPin = normalizePinToken(pinValue);
      if (!boardPin) continue;
      const normalizedPinName = normalizePinToken(pinName);
      if (!normalizedPinName) continue;
      if (!byPin.has(normalizedPinName)) {
        byPin.set(normalizedPinName, boardPin);
      }
    }
    componentToBoardPins.set(component.id, byPin);
  }

  for (const [componentId, pins] of componentToBoardPins) {
    if (pins.size === 0) {
      componentToBoardPins.set(componentId, new Map<string, string>());
    }
  }

  return { boardToComponent, componentToBoardPins, warnings };
}

function createRuntimeState(
  initialState: SimulationState | undefined,
  componentsById: Map<string, ComponentInstance>,
  clearedOutputFields: ReadonlyMap<string, readonly string[]>
): RuntimeState {
  const componentState = Object.fromEntries(
    [...componentsById.values()].map((component) => [
      component.id,
      { ...component.pins, ...initialState?.componentState?.[component.id] }
    ])
  );
  for (const [id, fields] of clearedOutputFields) {
    const output = componentState[id];
    if (!output) continue;
    for (const key of Object.keys(output)) {
      if (fields.includes(key.toUpperCase())) delete output[key];
    }
  }
  return {
    pinValues: normalizeBehavioralPinValues(initialState?.pinValues),
    pinOutputs: {},
    pinModes: {},
    componentState,
    serialLog: [...(initialState?.serialLog ?? [])],
    running: false,
    stepIndex: Number.isFinite(initialState?.stepIndex ?? 0) ? (initialState?.stepIndex ?? 0) : 0,
    delayRemainingMs: Number.isFinite(initialState?.delayRemainingMs ?? 0) ? (initialState?.delayRemainingMs ?? 0) : 0,
    warnings: [],
    halted: undefined
  };
}

function makePinFinder(componentToBoardPins: Map<string, Map<string, string>>, pinPreferences: string[]) {
  return (componentId: string | undefined) => {
    if (!componentId) return "";
    const byPin = componentToBoardPins.get(componentId);
    if (!byPin || byPin.size === 0) return "";

    for (const pin of pinPreferences) {
      const normalizedPreference = normalizePinToken(pin);
      const mapped = byPin.get(normalizedPreference);
      if (mapped) return mapped;
    }

    return Array.from(byPin.values())[0] ?? "";
  };
}

function makePinFinderAny(componentToBoardPins: Map<string, Map<string, string>>) {
  return (componentId: string | undefined, exactPins: string[] = []) => {
    if (!componentId) return "";
    const byPin = componentToBoardPins.get(componentId);
    if (!byPin || byPin.size === 0) return "";

    for (const pin of exactPins) {
      const normalized = normalizePinToken(pin);
      if (!normalized) continue;
      const mapped = byPin.get(normalized);
      if (mapped) return mapped;
    }

    for (const fallback of [
      "SIGNAL",
      "PIN",
      "DATA",
      "TRIG",
      "ECHO",
      "OUT",
      "IN",
      "D0",
      "D1",
      "D2",
      "D3",
      "D4",
      "D5",
      "D6",
      "D7",
      "D8",
      "D9",
      "D10",
      "D11",
      "D12",
      "D13"
    ] as const) {
      const mapped = byPin.get(fallback);
      if (mapped) return mapped;
    }

    return Array.from(byPin.values())[0] ?? "";
  };
}

export function createCircuitRuntime(config: CircuitRuntimeConfig): CircuitRuntimeController {
  const analogSupplyNets = idealUnoAnalogSupplyNets(config.project);
  const analogSupplyInputs = new Map([...analogSupplyNets.values()].map(({ pin, voltage }) => [pin, voltage]));
  const initialDividers = idealUnoVoltageDividerNets(config.project);
  let dividers = new Map(initialDividers);
  const dividerNetsByPin = new Map([...initialDividers].map(([netId, divider]) => [divider.pin, netId]));
  const componentsById = new Map(config.project.components.map((instance) => [instance.id, instance] as const));
  const openKnobPins = new Map(config.project.components
    .filter(component => component.componentId === "potentiometer" && potentiometerWiperIssue(config.project, component))
    .map(component => [component.id, normalizePinToken(componentProgramPin(component, "signal"))]));
  const unavailableDhtIds = new Set(config.project.components
    .filter((component) => ["dht11", "dht22"].includes(component.componentId) &&
      dhtWiringIssue(config.project, component))
    .map((component) => component.id));
  const unavailableUltrasonicIds = new Set(config.project.components
    .filter((component) => component.componentId === "ultrasonic-hcsr04" && ultrasonicWiringIssue(config.project, component))
    .map((component) => component.id));
  const disconnectedOutputFields = new Map<string, readonly string[]>();
  const unavailableBuzzers = new Set<string>();
  const toneTimeRemainingMs = new Map<string, number>();
  const transientToneFields = new Map<string, readonly string[]>();
  for (const component of config.project.components) {
    const { id, componentId } = component;
    if (componentId === "lcd-1602-i2c" && lcdWiringIssue(config.project, id)) {
      disconnectedOutputFields.set(id, ["LASTTEXT", "BACKLIGHT"]);
    } else if (componentId === "neopixel-strip" && neoPixelWiringIssue(config.project, component)) {
      disconnectedOutputFields.set(id, ["NEOPIXEL", "NEOPIXELPIXELS", "RGB"]);
    } else if (componentId === "servo" && (servoSupplyIssue(config.project, id) || servoSignalIssue(config.project, component))) {
      disconnectedOutputFields.set(id, ["ANGLE", "PULSEWIDTHUS"]);
    } else if (componentId === "buzzer") {
      transientToneFields.set(id, ["TONEFREQUENCY", "TONEDURATION"]);
      const { boardId, nets } = config.project;
      if (boardId && nets && buzzerSignal({ boardId, nets }, component).issue) unavailableBuzzers.add(id);
    }
  }
  const clearedOutputFields = new Map([...disconnectedOutputFields, ...transientToneFields]);
  const callStack: RuntimeFrame[] = [];

  const { boardToComponent, componentToBoardPins, warnings } = createPinMaps(config.project, config.project.components);
  const openAnalogPins = new Set([...openKnobPins.values()].filter(pin => !boardToComponent.has(pin)));
  function restoreRuntimeState(initialState?: SimulationState) {
    const restored = createRuntimeState(initialState, componentsById, clearedOutputFields);
    for (const pin of openAnalogPins) delete restored.pinValues[pin];
    return restored;
  }
  const state = restoreRuntimeState(config.initialState);

  const findTargetPin = (componentId: string | undefined, pinPreferences: string[]) => {
    return makePinFinder(componentToBoardPins, pinPreferences)(componentId);
  };
  const findInputTargetPin = (componentId: string | undefined, exactPins: string[] = []) => {
    return makePinFinderAny(componentToBoardPins)(componentId, exactPins);
  };
  const findButtonInputPin = (componentId: string) => {
    const pin = findInputTargetPin(componentId, ["BUTTON", "SIGNAL", "IN", "PIN", "BTN"]);
    return /^(?:A)?\d+$/u.test(pin) ? pin : "";
  };
  const findProgramSignalPin = (componentId: string, legacyNames: string[]) => {
    const component = componentsById.get(componentId);
    const configuredPin = component ? normalizePinToken(componentProgramPin(component, "signal")) : "";
    if (/^(?:A)?\d+$/u.test(configuredPin)) return configuredPin;
    const legacyPin = findTargetPin(componentId, legacyNames);
    return /^(?:A)?\d+$/u.test(legacyPin) ? legacyPin : "";
  };

  const rootWarnings = [...warnings];
  const initialFrame: RuntimeFrame = {
    type: "root",
    steps: config.project.program,
    index: 0
  };
  callStack.push(initialFrame);

  function appendSerialLine(line: string) {
    state.serialLog.push(String(line));
    if (state.serialLog.length > 160) {
      state.serialLog.splice(0, state.serialLog.length - 160);
    }
  }

  function setPinValue(pin: string, value: PinValue) {
    state.pinValues[pin] = value;
    const binding = boardToComponent.get(pin);
    if (binding && binding.kind === "component") {
      const componentState = (state.componentState[binding.componentId] = state.componentState[binding.componentId] ?? {});
      componentState[binding.pin] = value;
    }
  }

  function getPinValue(pin: string, fallback: PinValue = "LOW"): PinValue {
    const normalizedPin = normalizePinToken(pin);
    if (!normalizedPin) return fallback;
    return state.pinValues[normalizedPin] ?? fallback;
  }

  function pinModeKey(pin: string) {
    return config.project.boardId === "arduino-uno" ? unoAnalogPin(pin) ?? pin : pin;
  }

  function writePin(pin: string, value: PinValue) {
    const target = normalizePinToken(pin);
    if (!target) return false;
    const level = normalizePinValue(value);
    const key = pinModeKey(target);
    const mode = state.pinModes[key];
    const drivesOutput = mode === undefined || mode === "OUTPUT";
    const outputChanged = drivesOutput && state.pinOutputs[target] !== level;
    if (config.project.boardId === "arduino-uno" && /^A[0-5]$/u.test(key)) {
      const alias = String(Number(key.slice(1)) + 14);
      delete state.pinOutputs[target === key ? alias : key];
    }
    if (drivesOutput) {
      state.pinOutputs[target] = level;
    } else {
      delete state.pinOutputs[target];
    }
    setPinValue(target, level);
    return outputChanged;
  }

  function setComponentStateValue(componentId: string, key: string, value: PinValue) {
    const normalizedKey = normalizePinToken(key) || key;
    if (!normalizedKey) return;

    state.componentState[componentId] = state.componentState[componentId] ?? {};
    const normalizedValue = normalizePinValue(value);
    state.componentState[componentId][normalizedKey] = normalizedValue;

    const boardPin = getComponentBoardPin(componentId, normalizedKey);
    if (boardPin) {
      state.pinValues[boardPin] = normalizedValue;
    }
  }

  function getComponentPinValue(componentId: string, pinName: string, fallback: PinValue = "LOW") {
    const bindingPin = normalizePinToken(pinName);
    const byComponent = state.componentState[componentId];
    if (!bindingPin || !byComponent) return fallback;
    return byComponent[bindingPin] ?? fallback;
  }

  function getComponentBoardPin(componentId: string, pinName: string) {
    const byPin = componentToBoardPins.get(componentId);
    if (!byPin) return "";
    const normalizedPinName = normalizePinToken(pinName);
    return byPin.get(normalizedPinName) ?? "";
  }

  function resetState(nextState?: SimulationState) {
    dividers = new Map(initialDividers);
    const restored = restoreRuntimeState(nextState);
    state.pinValues = restored.pinValues;
    state.pinOutputs = restored.pinOutputs;
    state.pinModes = restored.pinModes;
    state.componentState = restored.componentState;
    state.serialLog = restored.serialLog;
    state.running = false;
    state.stepIndex = restored.stepIndex;
    state.delayRemainingMs = restored.delayRemainingMs;
    state.warnings = [...rootWarnings];
    state.halted = undefined;
    toneTimeRemainingMs.clear();

    callStack.length = 0;
    callStack.push({
      type: "root",
      steps: config.project.program,
      index: 0
    });
  }

  function resolveInputPin(componentId: string | undefined, pinPreferences: string[], fallbackStateKey = "value") {
    if (!componentId) return "";
    const boardPin = findInputTargetPin(componentId, pinPreferences);
    if (boardPin) return boardPin;
    const fallback = getComponentPinValue(componentId, fallbackStateKey, "LOW");
    if (fallback === "LOW") {
      return "";
    }
    return normalizePinToken(fallback);
  }

  function nextActiveFrame(): RuntimeFrame | null {
    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1]!;

      if (frame.type === "root" && frame.steps.length === 0) {
        state.running = false;
        state.halted = "done";
        return null;
      }

      if (frame.index < frame.steps.length) {
        return frame;
      }

      if (frame.type === "root") {
        if (state.halted === "blocked") return null;
        frame.index = 0;
        return frame;
      }

      if (frame.type === "repeat") {
        frame.remaining -= 1;
        if (frame.remaining <= 0) {
          callStack.pop();
          continue;
        }
        frame.index = 0;
        continue;
      }

      if (frame.type !== "while") {
        callStack.pop();
        continue;
      }

      const whileFrame = frame;
      const conditionMet = resolveCondition(getPinValue(whileFrame.pin), whileFrame.expected);
      if (!conditionMet) {
        callStack.pop();
        continue;
      }

      if (whileFrame.iterations >= whileFrame.maxIterations) {
        warn("while-pin reached safety limit and was stopped.");
        state.halted = "blocked";
        state.running = false;
        callStack.length = 0;
        return null;
      }

      whileFrame.iterations += 1;
      whileFrame.index = 0;
    }

    state.running = false;
    if (!state.halted) {
      state.halted = "done";
    }
    return null;
  }

  function appendWarning(message: string) {
    state.warnings.push(message);
  }

  function warn(message: string) {
    appendWarning(message);
  }

  function resolveCondition(pinValue: PinValue, expected: "HIGH" | "LOW") {
    return asLogicState(pinValue) === expected;
  }

  function analogOutput(pin: string) {
    const alias = String(Number(pin.slice(1)) + 14);
    return state.pinOutputs[pin] ?? state.pinOutputs[alias];
  }

  function dividerVoltage(pin: string): number | undefined {
    const mode = state.pinModes[pin];
    if (mode !== undefined && mode !== "INPUT") return undefined;
    if (analogOutput(pin) !== undefined) return undefined;
    const id = dividerNetsByPin.get(pin);
    const divider = id === undefined ? undefined : dividers.get(id);
    return divider ? dividerJunctionVoltage(divider) : undefined;
  }

  function validateDividerResistance({ pin, upperOhms, lowerOhms }: DividerResistance) {
    const id = dividerNetsByPin.get(pin);
    const divider = id === undefined ? undefined : dividers.get(id);
    if (id === undefined || !divider) {
      throw new Error("This divider is no longer available.");
    }
    if (![upperOhms, lowerOhms].every(value => Number.isFinite(value) && value > 0)) {
      throw new Error("Enter two resistances greater than zero.");
    }
    return { id, divider };
  }

  function setDividerResistance(adjustment: DividerResistance) {
    const { id, divider } = validateDividerResistance(adjustment);
    dividers.set(id, { ...divider, upperOhms: adjustment.upperOhms, lowerOhms: adjustment.lowerOhms });
  }

  function readAnalogPin(pin: string, fallback?: PinValue): PinValue {
    const analog = unoAnalogReadPin(pin);
    if (config.project.boardId === "arduino-uno" && analog) {
      const output = analogOutput(analog);
      if (output === "HIGH" || output === true) return 1023;
      if (output === "LOW" || output === false) return 0;
    }
    const volts = analog === undefined || state.pinModes[analog] === "OUTPUT"
      ? undefined
      : analogSupplyInputs.get(analog) ?? dividerVoltage(analog);
    return volts === undefined ? getPinValue(pin, fallback) : idealUnoAdcCounts(volts);
  }

  function readInputState(step: { componentId?: string; pin?: PinValue }, readPin = getPinValue) {
    const pin = toPinToken(step.pin);
    if (pin) {
      return readPin(pin);
    }
    const openKnobPin = step.componentId && openKnobPins.get(step.componentId);
    if (openKnobPin) return readPin(openKnobPin, 0);
    if (step.componentId && componentsById.get(step.componentId)?.componentId === "button") {
      const inputPin = findButtonInputPin(step.componentId);
      const programPin = inputPin || findProgramSignalPin(step.componentId, []);
      if (programPin) return readPin(programPin, inputPin ? "LOW" : "HIGH");
      return getComponentPinValue(step.componentId, "value", "LOW");
    }
    const inputPin = step.componentId ? findInputTargetPin(step.componentId, ["SIGNAL", "PIN", "DATA", "IN", "OUT", "VALUE"]) : "";
    if (inputPin) {
      return readPin(inputPin);
    }
    if (step.componentId) {
      return getComponentPinValue(step.componentId, "value", "LOW");
    }
    return "LOW";
  }

  function executeStep(step: ProgramStep) {
    switch (step.kind) {
      case "digital-write": {
        const target = step.componentId ? findProgramSignalPin(step.componentId, ["SIGNAL", "PIN", "OUT", "LED", "DOUT", "VALUE"]) : normalizePinToken(step.pin);
        if (!target) {
          warn("Missing target pin for digital-write.");
          return;
        }

        const value = normalizePinValue(step.value);
        writePin(target, value);
        appendSerialLine(`digital ${target} = ${String(value)}`);
        break;
      }

      case "pin-mode": {
        const target = normalizePinToken(step.pin);
        if (!target) {
          warn("Missing pin for pin-mode.");
          return;
        }
        const key = pinModeKey(target);
        state.pinModes[key] = step.mode;
        if (step.mode !== "OUTPUT") {
          delete state.pinOutputs[target];
          delete state.pinOutputs[key];
          if (config.project.boardId === "arduino-uno" && /^A[0-5]$/u.test(key)) {
            delete state.pinOutputs[String(Number(key.slice(1)) + 14)];
          }
        }
        appendSerialLine(`pinMode ${target} = ${step.mode}`);
        break;
      }

      case "digital-toggle": {
        const target = normalizePinToken(step.pin);
        if (!target) {
          warn("Missing pin for digital-toggle.");
          return;
        }
        const next = asLogicState(getPinValue(target)) === "HIGH" ? "LOW" : "HIGH";
        writePin(target, next);
        appendSerialLine(`digital ${target} toggled`);
        break;
      }

      case "analog-write": {
        const target = step.componentId
          ? findTargetPin(step.componentId, ["PWM", "SIGNAL", "PIN", "ANALOG", "LED", "SDA", "SCL"])
          : normalizePinToken(step.pin);
        if (!target) {
          warn("Missing target pin for analog-write.");
          return;
        }

        const level = clamp(asNumber(step.value), 0, 255);
        state.pinModes[pinModeKey(target)] = "OUTPUT";
        writePin(target, level);
        appendSerialLine(`analog ${target} = ${level}`);
        break;
      }

      case "delay": {
        state.delayRemainingMs += clampDelay(step.ms);
        break;
      }

      case "delay-microseconds": {
        state.delayRemainingMs += clampDelay(step.us / 1000);
        break;
      }

      case "serial-echo":
        // Virtual UART input is available in compiled firmware.
        break;
      case "serial-print": {
        appendSerialLine(`${step.value}${step.newline === false ? "" : "\n"}`);
        break;
      }

      case "digital-if-write": {
        const outputPin = normalizePinToken(step.outputPin);
        const inputPin = normalizePinToken(step.inputPin);
        const outputValue = normalizePinValue(step.outputValue);
        if (!outputPin || !inputPin) {
          warn("digital-if-write has incomplete pins.");
          return;
        }

        const resolvedInput = getPinValue(inputPin);
        const value = resolveCondition(resolvedInput, step.expectedValue) ? outputValue : "LOW";
        writePin(outputPin, value);
        break;
      }

      case "if-pin": {
        const input = resolveCondition(readInputState(step), step.expectedValue);
        if (input) {
          callStack.push({
            type: "repeat",
            steps: step.then,
            index: 0,
            remaining: 1
          });
        }
        break;
      }

      case "if-pin-else": {
        const input = resolveCondition(readInputState(step), step.expectedValue);
        const branch = input ? step.then : (step.else ?? []);
        if (branch.length > 0) {
          callStack.push({
            type: "repeat",
            steps: branch,
            index: 0,
            remaining: 1
          });
        }
        break;
      }

    case "while-pin": {
        const pin = toPinToken(step.pin);
        if (!pin) {
          warn("while-pin has missing pin.");
          return;
        }

        if (!resolveCondition(getPinValue(pin), step.expectedValue)) {
          return;
        }

        if (getExistingWhileFrame(pin, step.expectedValue)) {
          return;
        }

        callStack.push({
          type: "while",
          steps: step.body,
          index: 0,
          pin,
          expected: step.expectedValue,
          iterations: 0,
          maxIterations: MAX_WHILE_ITERATIONS
        });
        break;
      }

      case "repeat": {
        const count = clampDelay(asNumber(step.count));
        if (count <= 0) return;
        callStack.push({
          type: "repeat",
          steps: step.body,
          index: 0,
          remaining: count
        });
        break;
      }

      case "button-controls-led": {
        const buttonPin = findButtonInputPin(step.buttonId);
        const programPin = buttonPin || findProgramSignalPin(step.buttonId, []);
        const ledPin = findTargetPin(step.ledId, ["LED", "SIGNAL", "PIN"]);

        const buttonValue = programPin
          ? getPinValue(programPin, buttonPin ? "LOW" : "HIGH")
          : getComponentPinValue(step.buttonId, "state", "HIGH");
        const pressed = asLogicState(buttonValue) === "LOW";

        if (!ledPin) {
          warn("button-controls-led missing LED mapping.");
          return;
        }

        const ledValue: PinValue = pressed ? "HIGH" : "LOW";
        const outputChanged = writePin(ledPin, ledValue);
        if (buttonPin) {
          const boardPin = getComponentBoardPin(step.buttonId, "BUTTON") ?? getComponentBoardPin(step.buttonId, "SIGNAL") ?? "";
          if (boardPin) {
            state.pinValues[boardPin] = pressed ? "LOW" : "HIGH";
          }
        } else {
          setComponentStateValue(step.buttonId, "state", pressed ? "LOW" : "HIGH");
        }
        setComponentStateValue(step.ledId, "value", ledValue);
        if (outputChanged) appendSerialLine(`${step.buttonId}: ${pressed ? "pressed" : "released"}`);
        break;
      }

      case "potentiometer-controls-servo": {
        const openKnobPin = openKnobPins.get(step.potentiometerId);
        const potentiometerPin = openKnobPin ?? findInputTargetPin(step.potentiometerId, ["SIGNAL", "ANALOG", "POT", "OUT", "DATA"]);
        const servoPin = findProgramSignalPin(step.servoId, ["SERVO", "PWM", "SIGNAL", "PIN"]);

        if (!potentiometerPin || !servoPin) {
          warn("potentiometer-controls-servo missing pin mapping.");
          return;
        }

        const raw = asNumber(getPinValue(potentiometerPin, 0));
        const angle = Math.round(clamp((raw / 1023) * 180, 0, 180));
        const outputChanged = writePin(servoPin, angle);
        if (!disconnectedOutputFields.has(step.servoId)) setComponentStateValue(step.servoId, "angle", angle);
        if (outputChanged) appendSerialLine(`${step.servoId}: ${angle} deg`);
        break;
      }

      case "servo-write": {
        const pin = findProgramSignalPin(step.componentId, ["SERVO", "PWM", "SIGNAL", "PIN"]);
        if (!pin) {
          warn("servo-write missing servo pin mapping.");
          return;
        }

        const angle = clamp(asNumber(step.angle), 0, 180);
        writePin(pin, angle);
        if (!disconnectedOutputFields.has(step.componentId)) setComponentStateValue(step.componentId, "angle", angle);
        appendSerialLine(`${step.componentId}: ${angle} deg`);
        break;
      }

      case "dc-motor-write": {
        const in1 = findTargetPin(step.componentId, ["IN1"]);
        const in2 = findTargetPin(step.componentId, ["IN2"]);
        const enable = findTargetPin(step.componentId, ["ENABLE", "PWM"]);
        const speed = step.direction === "stop" ? 0 : clamp(asNumber(step.speed), 0, 255);
        const in1Value: PinValue = step.direction === "forward" ? "HIGH" : "LOW";
        const in2Value: PinValue = step.direction === "reverse" ? "HIGH" : "LOW";

        if (!in1 || !in2 || !enable) {
          warn("dc-motor-write missing motor driver pin mapping.");
          return;
        }

        writePin(in1, in1Value);
        writePin(in2, in2Value);
        writePin(enable, speed);
        setComponentStateValue(step.componentId, "direction", step.direction);
        setComponentStateValue(step.componentId, "speed", speed);
        appendSerialLine(`${step.componentId}: ${step.direction} ${speed}`);
        break;
      }

      case "joystick-serial": {
        const xPin = findInputTargetPin(step.componentId, ["X"]);
        const yPin = findInputTargetPin(step.componentId, ["Y"]);
        const buttonPin = findInputTargetPin(step.componentId, ["BUTTON", "SW"]);
        const x = clamp(asNumber(xPin ? getPinValue(xPin) : getComponentPinValue(step.componentId, "x", 512)), 0, 1023);
        const y = clamp(asNumber(yPin ? getPinValue(yPin) : getComponentPinValue(step.componentId, "y", 512)), 0, 1023);
        const button = asLogicState(buttonPin ? getPinValue(buttonPin) : getComponentPinValue(step.componentId, "button", "HIGH"));

        setComponentStateValue(step.componentId, "x", x);
        setComponentStateValue(step.componentId, "y", y);
        setComponentStateValue(step.componentId, "button", button);
        appendSerialLine(`${step.componentId}: x ${Math.round(x)} y ${Math.round(y)} button ${button}`);
        break;
      }

      case "rgb-write": {
        const pin = findTargetPin(step.componentId, ["RGB", "SIGNAL", "PIN"]);
        const red = clamp(asNumber(step.red), 0, 255);
        const green = clamp(asNumber(step.green), 0, 255);
        const blue = clamp(asNumber(step.blue), 0, 255);
        const value = `rgb(${Math.round(red)}, ${Math.round(green)}, ${Math.round(blue)})`;

        if (pin) {
          writePin(pin, value);
        }
        setComponentStateValue(step.componentId, "rgb", value);
        appendSerialLine(`${step.componentId}: rgb ${value}`);
        break;
      }

      case "ultrasonic-serial": {
        if (unavailableUltrasonicIds.has(step.componentId)) {
          appendSerialLine(`${step.label ?? step.componentId}: no echo`);
          break;
        }
        const legacyDistance = getComponentPinValue(step.componentId, "distanceCm", 42);
        const distance = clamp(
          asNumber(getComponentPinValue(step.componentId, "targetDistanceCm", legacyDistance)),
          2,
          400
        );
        setComponentStateValue(step.componentId, "targetDistanceCm", distance);
        setComponentStateValue(step.componentId, "distanceCm", distance);
        appendSerialLine(`${step.label ?? step.componentId}: ${Math.round(distance)}`);
        break;
      }

      case "dht-serial": {
        if (unavailableDhtIds.has(step.componentId)) {
          appendSerialLine(`${step.componentId}: no sensor response`);
          break;
        }
        const legacyTempC = getComponentPinValue(step.componentId, "tempC", 22);
        const tempC = clamp(
          asNumber(getComponentPinValue(step.componentId, "temperatureC", legacyTempC)),
          -40,
          125
        );
        const humidity = clamp(asNumber(getComponentPinValue(step.componentId, "humidity", 45)), 0, 100);
        appendSerialLine(`${step.componentId}_temp: ${Math.round(tempC)}`);
        appendSerialLine(`${step.componentId}_humidity: ${Math.round(humidity)}%`);
        break;
      }

      case "lcd-print":
      case "oled-print": {
        if (step.kind === "lcd-print" && disconnectedOutputFields.has(step.componentId)) break;
        setComponentStateValue(step.componentId, "lastText", step.text);
        appendSerialLine(`${step.componentId}: ${step.text}`);
        break;
      }

      case "neopixel-fill": {
        const pin = findProgramSignalPin(step.componentId, ["PIN", "DOUT", "DIN", "PIXEL", "DATA", "SIGNAL"]);
        const red = clamp(asNumber(step.red), 0, 255);
        const green = clamp(asNumber(step.green), 0, 255);
        const blue = clamp(asNumber(step.blue), 0, 255);
        const value = `rgb(${Math.round(red)}, ${Math.round(green)}, ${Math.round(blue)})`;
        if (pin) {
          writePin(pin, value);
        }
        if (!disconnectedOutputFields.has(step.componentId)) {
          setComponentStateValue(step.componentId, "neopixel", value);
        }
        appendSerialLine(`${step.componentId}: ${value}`);
        break;
      }

      case "tone": {
        const { componentId } = step;
        const frequency = clamp(step.frequency, 31, 20000);
        const duration = clamp(step.duration ?? 250, 0, 200000);
        if (!unavailableBuzzers.has(componentId)) {
          setComponentStateValue(componentId, "toneFrequency", frequency);
          setComponentStateValue(componentId, "toneDuration", duration);
          if (duration > 0) toneTimeRemainingMs.set(componentId, duration);
          else toneTimeRemainingMs.delete(componentId);
        }
        appendSerialLine(`tone ${componentId}: ${frequency}Hz for ${duration}ms`);
        break;
      }

      case "tone-stop": {
        if (!unavailableBuzzers.has(step.componentId)) stopTone(step.componentId);
        break;
      }

      case "relay-write": {
        const pin = findTargetPin(step.componentId, ["RELAY", "PIN", "SIGNAL"]);
        const value = normalizePinValue(step.value);
        if (pin) writePin(pin, value);
        setComponentStateValue(step.componentId, "relay", value);
        appendSerialLine(`${step.componentId}: relay ${value}`);
        break;
      }

      case "ir-read-serial": {
        const code = normalizePinValue(getComponentPinValue(step.componentId, "irCode", "0xFFA25D"));
        appendSerialLine(`${step.componentId}: ${String(code)}`);
        break;
      }

      case "read-analog-serial": {
        const raw = readInputState(step, readAnalogPin);
        const value = clamp(asNumber(raw), 0, 1023);
        appendSerialLine(`${step.label ?? step.componentId ?? "Analog"}: ${Math.round(value)}`);
        break;
      }

      case "read-digital-serial": {
        const input = readInputState(step);
        appendSerialLine(`${step.label ?? step.componentId ?? "Digital"}: ${asLogicState(input)}`);
        break;
      }

      default:
        warn(`Unsupported block ${(step as { kind: string }).kind}; it was skipped in simulation.`);
        break;
    }
  }

  function getExistingWhileFrame(pin: string, expected: "HIGH" | "LOW") {
    for (const frame of callStack) {
      if (frame.type === "while" && frame.pin === pin && frame.expected === expected) {
        return frame;
      }
    }
    return null;
  }

  function stopTone(componentId: string) {
    toneTimeRemainingMs.delete(componentId);
    setComponentStateValue(componentId, "toneFrequency", 0);
    setComponentStateValue(componentId, "toneDuration", 0);
  }

  function runStep(maxOperations: number, elapsedMs = 0) {
    if (state.halted === "blocked") return getSnapshot();
    if (!state.running) {
      state.running = true;
      if (state.halted) state.halted = undefined;
    }

    let operations = 0;
    const timedAdvance = elapsedMs > 0;
    let budgetMs = Math.max(0, elapsedMs || 0);
    while (operations < maxOperations && !state.halted) {
      if (!state.running) break;

      if (state.delayRemainingMs > 0) {
        if (timedAdvance && budgetMs === 0) break;
        const consumedMs = Math.min(state.delayRemainingMs, timedAdvance ? budgetMs : 1);
        state.delayRemainingMs -= consumedMs;
        if (timedAdvance) budgetMs -= consumedMs;
        for (const [componentId, remainingMs] of toneTimeRemainingMs) {
          if (remainingMs <= consumedMs) stopTone(componentId);
          else toneTimeRemainingMs.set(componentId, remainingMs - consumedMs);
        }
        state.stepIndex += 1;
        operations += 1;
        if (state.delayRemainingMs === 0) {
          appendSerialLine("delay complete");
        }
        if (timedAdvance && state.delayRemainingMs > 0) break;
        continue;
      }

      const frame = nextActiveFrame();
      if (!frame) break;

      const step = frame.steps[frame.index];
      frame.index += 1;
      state.stepIndex += 1;
      operations += 1;

      if (!step) {
        warn("Runtime hit an empty program block slot.");
        continue;
      }

      executeStep(step);
    }

    return getSnapshot();
  }

  function pause() {
    state.running = false;
  }

  function getSnapshot(): CircuitRuntimeSnapshot {
    return {
      pinValues: { ...state.pinValues },
      pinOutputs: { ...state.pinOutputs },
      ...(analogSupplyNets.size ? {
        supplyVoltagesByNet: Object.fromEntries([...analogSupplyNets].flatMap(([id, { pin, voltage }]) =>
          state.pinModes[pin] === "OUTPUT" || analogOutput(pin) !== undefined ? [] : [[id, voltage]]
        ))
      } : {}),
      quickDividers: Object.fromEntries([...dividers].flatMap(([netId, divider]) => {
        const junctionVolts = dividerVoltage(divider.pin);
        return junctionVolts === undefined ? [] : [[netId, { ...divider, junctionVolts }]];
      })),
      componentState: Object.fromEntries(
        Object.entries(state.componentState).map(([componentId, values]) => [componentId, { ...values }])
      ) as Record<string, Record<string, PinValue>>,
      serialLog: [...state.serialLog],
      running: state.running,
      stepIndex: state.stepIndex,
      delayRemainingMs: state.delayRemainingMs,
      halted: state.halted,
      warnings: [...state.warnings]
    };
  }

  function isStopped() {
    return !state.running || state.halted === "done" || state.halted === "blocked";
  }

  function getPersistedState(): SimulationState {
    return {
      pinValues: { ...state.pinValues },
      componentState: Object.fromEntries(
        Object.entries(state.componentState).map(([componentId, values]) => [componentId, { ...values }])
      ) as Record<string, Record<string, PinValue>>,
      serialLog: [...state.serialLog],
      running: state.running,
      stepIndex: state.stepIndex,
      delayRemainingMs: state.delayRemainingMs
    };
  }

  function setInput(target: string, value: PinValue) {
    const pin = normalizePinToken(target);
    if (!pin) return;
    setPinValue(pin, normalizePinValue(value));
  }

  function setInputs(inputs: Record<string, PinValue>) {
    for (const [target, value] of Object.entries(inputs)) {
      setInput(target, value);
    }
  }

  function setComponentState(componentId: string, key: string, value: PinValue) {
    setComponentStateValue(componentId, key, value);
  }

  resetState(config.initialState);

  return {
    run: (maxOperations = MAX_RUN_STEPS, elapsedMs = 0) => runStep(maxOperations, elapsedMs),
    step: () => runStep(1),
    reset: (nextState) => resetState(nextState),
    pause,
    setInput,
    setInputs,
    setComponentState,
    setDividerResistance,
    validateDividerResistance,
    getSnapshot,
    getPersistedState,
    isStopped
  };
}
