import { useEffect, useState, type CSSProperties } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Cpu,
  ExternalLink,
  Globe2,
  Pause,
  RotateCcw,
  Play,
  RadioTower,
  Sparkles,
  TabletSmartphone,
  Wrench,
  Zap
} from "lucide-react";
import {
  defaultBenchControlValues,
  simulateBenchReadings,
  type CircuitStudioBreadboardTone,
  type CircuitStudioBenchControl,
  type CircuitStudioBenchControlValue,
  type CircuitStudioBenchReading,
  type CircuitStudioBenchTest,
  type CircuitStudioBenchTestTone,
  type CircuitStudioEventTone,
  type CircuitStudioModel,
  type CircuitStudioSimulatorTone,
  type CircuitStudioStepState
} from "./circuitStudio";
import type {
  BoardDefinition,
  CircuitEndpoint,
  CircuitWire,
  ComponentDefinition,
  PinValue,
  ProjectDocument
} from "@abl/block-schema";
import type { CircuitRuntimeSnapshot } from "./circuitRuntime";
import type { WiringCanvasConnection, WiringCanvasModel } from "./wiringCanvas";
import CircuitLabCanvas, { type SelectedCircuitWire } from "./CircuitLabCanvas";
import type { SimulationRuntimeDiagnostics } from "./useSimulationRuntime";
import type { CompiledFirmwareRuntimeDiagnostics } from "./useCompiledFirmwareRuntime";
import type { FirmwareArtifact } from "./compilerAdapter";
import type { RuntimeBoardInput, RuntimeBoardInputTarget } from "./boardInputs";

type RuntimeDiagnostics = SimulationRuntimeDiagnostics | CompiledFirmwareRuntimeDiagnostics;
type SimulationEngine = "quick" | "firmware";

type Props = {
  focus?: "wire" | "test";
  model: CircuitStudioModel;
  project: ProjectDocument;
  board?: BoardDefinition;
  definitions: ComponentDefinition[];
  generatedCode?: string;
  runtimeSnapshot?: CircuitRuntimeSnapshot;
  runtimeDiagnostics?: RuntimeDiagnostics;
  runtimeInputPins?: RuntimeBoardInput[];
  simulationEngine?: SimulationEngine;
  onSimulationEngineChange?: (engine: SimulationEngine) => void;
  onPrepareFirmwareSimulation?: () => void;
  firmwareCompilerAvailable?: boolean;
  compiledFirmwareArtifact?: FirmwareArtifact | null;
  wiring?: WiringCanvasModel;
  boardPinOptions?: string[];
  onRunSimulation?: () => void;
  onPauseSimulation?: () => void;
  onSpeedChange?: (speed: number) => void;
  simulationSpeed?: number;
  isSimulationRunning?: boolean;
  onStepSimulation?: () => void;
  onResetSimulation?: () => void;
  onSetInput?: (target: RuntimeBoardInputTarget, value: PinValue) => void;
  onAddComponent?: (definition: ComponentDefinition) => void;
  onMoveComponent?: (instanceId: string, x: number, y: number) => void;
  onRotateComponent?: (instanceId: string) => void;
  onDuplicateComponent?: (instanceId: string) => void;
  onDeleteComponent?: (instanceId: string) => void;
  onConnectTerminals?: (from: CircuitEndpoint, to: CircuitEndpoint) => void;
  onReconnectWire?: (selection: SelectedCircuitWire, end: "from" | "to", endpoint: CircuitEndpoint) => void;
  onUpdateWire?: (
    selection: SelectedCircuitWire,
    patch: Partial<Pick<CircuitWire, "color" | "controlPoints">>
  ) => void;
  onDeleteWire?: (selection: SelectedCircuitWire) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUpdateConnectionPin?: (instanceId: string, pinName: string, value: string) => void;
  onExportWokwiProject?: () => void;
  onOpenCode?: () => void;
};

type CircuitStudioView = "guided" | "manual" | "threeD";

function stepIcon(state: CircuitStudioStepState) {
  if (state === "done") return <CheckCircle2 size={16} />;
  if (state === "warning" || state === "blocked") return <AlertTriangle size={16} />;
  return <Sparkles size={16} />;
}

function eventIcon(tone: CircuitStudioEventTone) {
  if (tone === "wait") return <Clock3 size={15} />;
  if (tone === "serial") return <RadioTower size={15} />;
  if (tone === "input") return <Cpu size={15} />;
  return <Zap size={15} />;
}

function virtualTimeLabel(virtualTimeUs: number) {
  if (virtualTimeUs < 1_000) return `${virtualTimeUs} µs`;
  if (virtualTimeUs < 1_000_000) return `${Math.round(virtualTimeUs / 1_000)} ms`;
  return `${(virtualTimeUs / 1_000_000).toFixed(1)} s`;
}

function fidelityLabel(value: string | undefined) {
  if (!value) return "Checking";
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

export function SimulationRuntimeDiagnosticsView({
  diagnostics
}: {
  diagnostics?: RuntimeDiagnostics;
}) {
  if (!diagnostics) return null;
  const compiled = diagnostics.backend === "avr8js-uno-v1";
  const compiledCapabilities = compiled
    ? (diagnostics as CompiledFirmwareRuntimeDiagnostics).capabilities
    : undefined;
  const behavioralCapabilities = !compiled
    ? (diagnostics as SimulationRuntimeDiagnostics).capabilities
    : undefined;
  const isolation =
    diagnostics.isolation === "worker"
      ? "Worker"
      : diagnostics.isolation === "main-thread"
        ? "Main thread"
        : "Checking";
  const backend = compiled ? "Compiled AVR" : diagnostics.backend === "behavioral-ir-v1" ? "Behavioral IR" : "Starting";

  return (
    <div className="runtime-diagnostics" aria-label="Simulation runtime diagnostics">
      <div className="simulator-stats">
        <span>
          <strong>{backend}</strong>
          engine
        </span>
        <span>
          <strong>{isolation}</strong>
          isolation
        </span>
        <span>
          <strong>{virtualTimeLabel(diagnostics.virtualTimeUs)}</strong>
          virtual time
        </span>
        {compiled && "artifactOrigin" in diagnostics && diagnostics.artifactOrigin ? (
          <span>
            <strong>{diagnostics.artifactOrigin === "cache" ? "Cached exact HEX" : "Fresh compile"}</strong>
            artifact source
          </span>
        ) : null}
      </div>
      {diagnostics.fallbackReason && (
        <span className="warning-row">
          <AlertTriangle size={12} />
          Worker fallback: {diagnostics.fallbackReason}
        </span>
      )}
      {diagnostics.error && (
        <span className="warning-row">
          <AlertTriangle size={12} />
          Runtime error: {diagnostics.error}
        </span>
      )}
      {compiled && compiledCapabilities ? (
        <details className="runtime-fidelity-details">
          <summary>Runtime fidelity</summary>
          <div className="simulator-item-list">
            <div className="simulator-item ready">
              <Cpu size={14} />
              <span>
                <strong>Compiled firmware · Full</strong>
                Runs the validated Arduino CLI Intel HEX on an ATmega328P instruction engine.
              </span>
            </div>
            <div className="simulator-item ready">
              <Clock3 size={14} />
              <span>
                <strong>CPU timing · Instruction-level</strong>
                Virtual time follows the 16 MHz Uno clock and modeled AVR peripherals.
              </span>
            </div>
            <div className="simulator-item partial">
              <AlertTriangle size={14} />
              <span>
                <strong>Components · Mapped state</strong>
                GPIO and ADC state are mapped to parts; voltage, current, and damage are not modeled.
              </span>
            </div>
          </div>
          {"artifactHash" in diagnostics && diagnostics.artifactHash ? (
            <small className="runtime-trace-id">Firmware {diagnostics.artifactHash.slice(0, 12)}</small>
          ) : null}
        </details>
      ) : behavioralCapabilities ? (
        <details className="runtime-fidelity-details">
          <summary>Runtime fidelity</summary>
          <div className="simulator-item-list">
            <div className="simulator-item ready">
              <Cpu size={14} />
              <span>
                <strong>Digital I/O · {fidelityLabel(behavioralCapabilities.fidelity.digitalIo)}</strong>
                Learning-oriented logic behavior is deterministic.
              </span>
            </div>
            <div className="simulator-item partial">
              <Clock3 size={14} />
              <span>
                <strong>Timing · {fidelityLabel(behavioralCapabilities.fidelity.timing)}</strong>
                Scheduler timestamps are deterministic; behavioral delays are not cycle-accurate.
              </span>
            </div>
            <div className="simulator-item blocked">
              <AlertTriangle size={14} />
              <span>
                <strong>Compiled firmware · {fidelityLabel(behavioralCapabilities.fidelity.compiledFirmware)}</strong>
                This mode runs block behavior, not compiled AVR firmware or electrical physics.
              </span>
            </div>
          </div>
          {"traceDigest" in diagnostics && diagnostics.traceDigest ? <small className="runtime-trace-id">Trace {diagnostics.traceDigest}</small> : null}
        </details>
      ) : null}
    </div>
  );
}

function benchIcon(tone: CircuitStudioBenchTestTone) {
  if (tone === "serial") return <RadioTower size={15} />;
  if (tone === "input") return <Cpu size={15} />;
  if (tone === "motion") return <Sparkles size={15} />;
  return <Zap size={15} />;
}

function simulatorIcon(tone: CircuitStudioSimulatorTone) {
  if (tone === "ready") return <CheckCircle2 size={15} />;
  if (tone === "blocked") return <AlertTriangle size={15} />;
  return <Globe2 size={15} />;
}

function breadboardIcon(tone: CircuitStudioBreadboardTone) {
  if (tone === "ready") return <CheckCircle2 size={15} />;
  if (tone === "blocked") return <AlertTriangle size={15} />;
  return <Cpu size={15} />;
}

function wirePath(wire: CircuitStudioModel["wires"][number]) {
  return `M ${wire.x1} ${wire.y1} C ${wire.c1x} ${wire.c1y}, ${wire.c2x} ${wire.c2y}, ${wire.x2} ${wire.y2}`;
}

type BenchControlState = Record<string, CircuitStudioBenchControlValue>;

function controlKey(testId: string, controlId: string) {
  return `${testId}:${controlId}`;
}

function valuesForTest(test: CircuitStudioBenchTest, controlState: BenchControlState) {
  const values = defaultBenchControlValues(test);
  test.simulation.controls.forEach((control) => {
    const key = controlKey(test.id, control.id);
    const value = controlState[key];
    if (value !== undefined) values[control.id] = value;
  });
  return values;
}

function formattedControlValue(control: CircuitStudioBenchControl, value: CircuitStudioBenchControlValue) {
  if (control.kind === "toggle") return value ? control.onLabel : control.offLabel;
  if (control.kind === "choice") return control.options.find((option) => option.value === value)?.label ?? String(value);
  return `${value}${control.unit ? ` ${control.unit}` : ""}`;
}

function nextRangeValue(control: Extract<CircuitStudioBenchControl, { kind: "range" }>, value: number, direction: -1 | 1) {
  const next = Math.max(control.min, Math.min(control.max, value + control.step * direction));
  return Number(next.toFixed(4));
}

function runtimePinValue(values: Record<string, PinValue>, pin: string): PinValue | undefined {
  const normalized = pin.trim().toUpperCase();
  const direct = values[normalized];
  if (direct !== undefined) return direct;
  const digital = /^(?:D)?(\d{1,2})$/u.exec(normalized);
  if (!digital) return undefined;
  const number = digital[1];
  return values[`D${number}`] ?? values[number ?? ""];
}

function runtimeBoardInputValue(
  snapshot: CircuitRuntimeSnapshot | undefined,
  input: RuntimeBoardInput
): PinValue | undefined {
  if (!input.target) return runtimePinValue(snapshot?.pinValues ?? {}, input.pin);
  const state = snapshot?.componentState[input.target.componentId];
  if (!state) return undefined;
  const direct = state[input.target.key];
  if (direct !== undefined) return direct;
  const normalizedKey = input.target.key.trim().toUpperCase();
  const matching = Object.entries(state).find(([key]) => key.trim().toUpperCase() === normalizedKey);
  return matching?.[1];
}

function asToggleValue(raw: unknown) {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") return raw !== 0;
  if (typeof raw === "string") {
    const normalized = raw.toLowerCase().trim();
    return normalized === "1" || normalized === "high" || normalized === "true" || normalized === "on";
  }
  return false;
}

function clampNumeric(value: unknown, fallback: number, max = 1023, min = 0) {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function joystickPinRole(pinName: string) {
  const normalized = pinName.toLowerCase().trim();
  if (normalized === "x" || normalized.includes("x axis")) return "x";
  if (normalized === "y" || normalized.includes("y axis")) return "y";
  if (normalized === "button" || normalized === "sw" || normalized.includes("switch")) return "button";
  return undefined;
}

type JoystickInputGroup = {
  componentId: string;
  componentLabel: string;
  x?: RuntimeBoardInput;
  y?: RuntimeBoardInput;
  button?: RuntimeBoardInput;
};

export function groupJoystickInputs(entries: RuntimeBoardInput[]) {
  const groups = new Map<string, JoystickInputGroup>();
  entries.forEach((entry) => {
    const role = joystickPinRole(entry.pinName);
    if (!role) return;
    if ((role === "x" || role === "y") && entry.control.kind !== "analog") return;
    if (role === "button" && entry.control.kind === "analog") return;
    const group = groups.get(entry.componentId) ?? { componentId: entry.componentId, componentLabel: entry.componentLabel };
    group[role] = entry;
    groups.set(entry.componentId, group);
  });

  return Array.from(groups.values()).filter((group) => group.x || group.y || group.button);
}

function pullupButtonPressed(value: PinValue | undefined) {
  if (value === undefined) return false;
  if (typeof value === "boolean") return !value;
  if (typeof value === "number") return value === 0;
  const normalized = String(value).toLowerCase().trim();
  return normalized === "0" || normalized === "low" || normalized === "false" || normalized === "pressed";
}

function BenchControl({
  control,
  value,
  onChange
}: { control: CircuitStudioBenchControl; value: CircuitStudioBenchControlValue; onChange: (value: CircuitStudioBenchControlValue) => void }) {
  if (control.kind === "toggle") {
    const pressed = Boolean(value);
    return (
      <button className={`bench-toggle ${pressed ? "active" : ""}`} type="button" aria-pressed={pressed} onClick={() => onChange(!pressed)}>
        <span>{control.label}</span>
        <strong>{pressed ? control.onLabel : control.offLabel}</strong>
      </button>
    );
  }

  if (control.kind === "choice") {
    return (
      <div className="bench-choice" role="group" aria-label={control.label}>
        <span>{control.label}</span>
        <div>
          {control.options.map((option) => (
            <button
              className={value === option.value ? "active" : ""}
              key={option.value}
              type="button"
              aria-pressed={value === option.value}
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const numericValue = typeof value === "number" ? value : control.defaultValue;
  return (
    <label className="bench-range">
      <span>
        {control.label}
        <output>{formattedControlValue(control, numericValue)}</output>
      </span>
      <div className="bench-range-row">
        <button type="button" aria-label={`Decrease ${control.label}`} onClick={() => onChange(nextRangeValue(control, numericValue, -1))}>
          -
        </button>
        <input
          type="range"
          min={control.min}
          max={control.max}
          step={control.step}
          value={numericValue}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
        />
        <button type="button" aria-label={`Increase ${control.label}`} onClick={() => onChange(nextRangeValue(control, numericValue, 1))}>
          +
        </button>
      </div>
      {(control.lowLabel || control.highLabel) && (
        <small>
          <span>{control.lowLabel}</span>
          <span>{control.highLabel}</span>
        </small>
      )}
    </label>
  );
}

function BenchReadout({ reading }: { reading: CircuitStudioBenchReading }) {
  return (
    <div className={`bench-readout ${reading.tone}`}>
      <span>{reading.label}</span>
      <strong>{reading.value}</strong>
    </div>
  );
}

export function BoardInputControl({
  input,
  value,
  onChange
}: {
  input: RuntimeBoardInput;
  value?: PinValue;
  onChange: (value: PinValue) => void;
}) {
  const { pin, componentLabel, pinName, control } = input;
  const label = pinName ? `${componentLabel} · ${pinName}` : componentLabel;

  if (control.kind === "input-pullup") {
    const pressed = pullupButtonPressed(value ?? control.defaultValue);
    return (
      <div className="board-input-pin">
        <span>
          {pin}
          <small>{label}</small>
        </span>
        <button
          className={`bench-toggle ${pressed ? "active" : ""}`}
          type="button"
          aria-label={`${label} on ${pin}: ${pressed ? "Pressed" : "Released"}`}
          aria-pressed={pressed}
          onClick={() => onChange(pressed ? control.releasedValue : control.pressedValue)}
        >
          {pressed ? "Pressed" : "Released"}
        </button>
      </div>
    );
  }

  if (control.kind === "digital") {
    const high = asToggleValue(value ?? control.defaultValue);
    return (
      <div className="board-input-pin">
        <span>
          {pin}
          <small>{label}</small>
        </span>
        <button
          className={`bench-toggle ${high ? "active" : ""}`}
          type="button"
          aria-label={`${label} on ${pin}: ${high ? control.highValue : control.lowValue}`}
          aria-pressed={high}
          onClick={() => onChange(high ? control.lowValue : control.highValue)}
        >
          {high ? control.highValue : control.lowValue}
        </button>
      </div>
    );
  }

  if (control.kind === "ultrasonic-distance") {
    const numericValue = clampNumeric(value, control.defaultValue, control.max, control.min);
    return (
      <label className="board-input-pin">
        <span>
          Target distance
          <small>{componentLabel}</small>
        </span>
        <input
          type="range"
          aria-label={`${componentLabel} target distance`}
          min={control.min}
          max={control.max}
          step={control.step}
          value={numericValue}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
        />
        <output>{numericValue} {control.unit}</output>
      </label>
    );
  }

  if (control.kind === "component-range") {
    const numericValue = clampNumeric(value, control.defaultValue, control.max, control.min);
    return (
      <label className="board-input-pin">
        <span>
          {control.label}
          <small>{componentLabel} · D{pin.replace(/^D/iu, "")}</small>
        </span>
        <input
          type="range"
          aria-label={`${componentLabel} ${control.label.toLowerCase()}`}
          min={control.min}
          max={control.max}
          step={control.step}
          value={numericValue}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
        />
        <output>{numericValue} {control.unit}</output>
      </label>
    );
  }

  const numericValue = clampNumeric(value, control.defaultValue, control.max);
  return (
    <label className="board-input-pin">
      <span>
        {pin}
        <small>{label}</small>
      </span>
      <input
        type="range"
        min={control.min}
        max={control.max}
        step={control.step}
        value={numericValue}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
      <output>{numericValue}</output>
    </label>
  );
}

export function JoystickInputPad({
  group,
  values,
  onChange
}: {
  group: JoystickInputGroup;
  values: Record<string, PinValue>;
  onChange: (pin: string, value: PinValue) => void;
}) {
  const xValue =
    group.x?.control.kind === "analog"
      ? clampNumeric(runtimePinValue(values, group.x.pin), group.x.control.defaultValue, group.x.control.max)
      : 512;
  const yValue =
    group.y?.control.kind === "analog"
      ? clampNumeric(runtimePinValue(values, group.y.pin), group.y.control.defaultValue, group.y.control.max)
      : 512;
  const buttonValue = group.button ? runtimePinValue(values, group.button.pin) ?? group.button.control.defaultValue : undefined;
  const pressed =
    group.button?.control.kind === "input-pullup"
      ? pullupButtonPressed(buttonValue)
      : asToggleValue(buttonValue);
  const nextButtonValue =
    group.button?.control.kind === "input-pullup"
      ? pressed
        ? group.button.control.releasedValue
        : group.button.control.pressedValue
      : group.button?.control.kind === "digital"
        ? pressed
          ? group.button.control.lowValue
          : group.button.control.highValue
        : undefined;

  return (
    <div className="joystick-input-card">
      <div className="joystick-input-head">
        <strong>{group.componentLabel}</strong>
        <span>Virtual joystick</span>
      </div>
      <div className="joystick-input-grid">
        {group.x ? (
          <label className="joystick-input-axis">
            <span>
              X axis
              <output>{xValue}</output>
            </span>
            <input
              type="range"
              min={0}
              max={1023}
              step={1}
              value={xValue}
              onChange={(event) => onChange(group.x!.pin, Number(event.currentTarget.value))}
            />
          </label>
        ) : null}
        {group.y ? (
          <label className="joystick-input-axis">
            <span>
              Y axis
              <output>{yValue}</output>
            </span>
            <input
              type="range"
              min={0}
              max={1023}
              step={1}
              value={yValue}
              onChange={(event) => onChange(group.y!.pin, Number(event.currentTarget.value))}
            />
          </label>
        ) : null}
        {group.button ? (
          <button
            className={`joystick-input-button ${pressed ? "active" : ""}`}
            type="button"
            aria-pressed={pressed}
            onClick={() => {
              if (nextButtonValue !== undefined) onChange(group.button!.pin, nextButtonValue);
            }}
          >
            <span>Button</span>
            <strong>{pressed ? "Pressed" : "Released"}</strong>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default function CircuitStudioPanel({
  focus = "wire",
  model,
  project,
  board,
  definitions,
  generatedCode,
  runtimeSnapshot,
  runtimeDiagnostics,
  runtimeInputPins,
  simulationEngine = "quick",
  onSimulationEngineChange,
  onPrepareFirmwareSimulation,
  firmwareCompilerAvailable = false,
  compiledFirmwareArtifact,
  wiring,
  boardPinOptions = [],
  onRunSimulation,
  onPauseSimulation,
  onSpeedChange,
  simulationSpeed = 1,
  isSimulationRunning = false,
  onStepSimulation,
  onResetSimulation,
  onSetInput,
  onAddComponent,
  onMoveComponent,
  onRotateComponent,
  onDuplicateComponent,
  onDeleteComponent,
  onConnectTerminals,
  onReconnectWire,
  onUpdateWire,
  onDeleteWire,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onUpdateConnectionPin,
  onExportWokwiProject,
  onOpenCode
}: Props) {
  const [controlState, setControlState] = useState<BenchControlState>({});
  const [studioView, setStudioView] = useState<CircuitStudioView>("guided");
  const [selectedBenchTestId, setSelectedBenchTestId] = useState<string>(model.benchTests[0]?.id ?? "");
  const [showProgramTrace, setShowProgramTrace] = useState(true);
  const boardInputPins = runtimeInputPins ?? [];
  const runtimePins = runtimeSnapshot?.pinValues ?? {};
  const runtimeSerial = runtimeSnapshot?.serialLog ?? [];
  const runtimeWarnings = runtimeSnapshot?.warnings ?? [];
  const runtimeComponents = runtimeSnapshot?.componentState ?? {};
  const firmwareBusy = runtimeDiagnostics?.status === "discovering" || runtimeDiagnostics?.status === "compiling";
  const firmwareReady = simulationEngine === "firmware" && runtimeDiagnostics?.backend === "avr8js-uno-v1" && Boolean(runtimeSnapshot);
  const runtimeStatus =
    runtimeDiagnostics?.status === "initializing"
      ? "Starting"
      : runtimeDiagnostics?.status === "discovering"
        ? "Checking compiler"
        : runtimeDiagnostics?.status === "compiling"
          ? "Compiling"
          : simulationEngine === "firmware" && runtimeDiagnostics?.status === "idle"
            ? "Compile first"
      : runtimeDiagnostics?.status === "error"
        ? "Unavailable"
        : runtimeSnapshot?.running
          ? "Running"
          : runtimeSnapshot?.halted === "blocked"
            ? "Blocked"
            : runtimeSnapshot?.halted === "done"
              ? "Done"
              : runtimeDiagnostics?.status === "paused"
                ? "Paused"
                : "Ready";
  const runBlocked = runtimeSnapshot?.halted === "blocked";
  const runtimeUnavailable =
    !runtimeDiagnostics ||
    runtimeDiagnostics.status === "initializing" ||
    runtimeDiagnostics.status === "discovering" ||
    runtimeDiagnostics.status === "compiling" ||
    runtimeDiagnostics.status === "idle" ||
    runtimeDiagnostics.status === "error";
  const runtimeTone =
    runtimeDiagnostics?.status === "error" || runBlocked
      ? "blocked"
      : runtimeDiagnostics?.status === "initializing" || runtimeDiagnostics?.status === "discovering" || runtimeDiagnostics?.status === "compiling" || runtimeDiagnostics?.status === "idle" || runtimeDiagnostics?.status === "paused"
        ? "warning"
        : "ready";
  const joystickInputGroups = groupJoystickInputs(boardInputPins);
  const groupedInputPins = new Set(
    joystickInputGroups.flatMap((group) => [group.x?.pin, group.y?.pin, group.button?.pin].filter((pin): pin is string => Boolean(pin)))
  );
  const standaloneInputPins = boardInputPins.filter((entry) => !groupedInputPins.has(entry.pin));
  const readyLabel =
    model.stats.errors > 0 ? `${model.stats.errors} fix${model.stats.errors === 1 ? "" : "es"}` : model.stats.warnings > 0 ? `${model.stats.warnings} review` : "Ready";

  useEffect(() => {
    if (!model.benchTests.some((test) => test.id === selectedBenchTestId)) {
      setSelectedBenchTestId(model.benchTests[0]?.id ?? "");
    }
  }, [selectedBenchTestId, model.benchTests]);

  const selectedBenchTest =
    model.benchTests.find((test) => test.id === selectedBenchTestId) ?? model.benchTests[0] ?? null;
  const selectedValues = selectedBenchTest ? valuesForTest(selectedBenchTest, controlState) : {};
  const selectedReadings = selectedBenchTest ? simulateBenchReadings(selectedBenchTest, selectedValues) : [];
  const serialEvents = model.events.filter((event) => event.tone === "serial");
  const latestSerialStart = Math.max(0, runtimeSerial.length - 24);
  const latestSerial = runtimeSerial.slice(-24);
  const componentStateRows = Object.entries(runtimeComponents).flatMap(([componentId, values]) =>
    Object.entries(values).map(([pin, value]) => ({ componentId, pin, value }))
  );

  return (
    <div className="circuit-panel" data-focus={focus}>
      <div className="circuit-hero">
        <div>
          <span>{focus === "test" ? "Test your project" : "Wire your circuit"}</span>
          <strong>{model.projectName}</strong>
        </div>
        <div className="circuit-stats" aria-label="Circuit summary">
          <span>
            <strong>{model.stats.components}</strong>
            parts
          </span>
          <span>
            <strong>{model.stats.wires}</strong>
            wires
          </span>
          <span className={model.stats.errors > 0 ? "blocked" : model.stats.warnings > 0 ? "warning" : "ready"}>
            <strong>{readyLabel}</strong>
            checks
          </span>
          <span className={runtimeTone} role="status" aria-live="polite" aria-atomic="true">
            <strong>{runtimeStatus}</strong>
            simulator
          </span>
        </div>
      </div>

      <div className="circuit-workbench circuit-workbench-direct">
        <CircuitLabCanvas
          project={project}
          board={board}
          definitions={definitions}
          runtimeSnapshot={runtimeSnapshot}
          runtimeInputPins={runtimeInputPins}
          onSetInput={onSetInput}
          onAddComponent={onAddComponent}
          onMoveComponent={onMoveComponent}
          onRotateComponent={onRotateComponent}
          onDuplicateComponent={onDuplicateComponent}
          onDeleteComponent={onDeleteComponent}
          onConnectTerminals={onConnectTerminals}
          onReconnectWire={onReconnectWire}
          onUpdateWire={onUpdateWire}
          onDeleteWire={onDeleteWire}
          onUndo={onUndo}
          onRedo={onRedo}
          canUndo={canUndo}
          canRedo={canRedo}
        />

        <aside className="circuit-guidance">
          <section className={`circuit-card simulator-card ${model.simulatorPlan.tone}`}>
            <div className="circuit-card-heading">
              <strong role="heading" aria-level={3}>Simulator Readiness</strong>
              <span>{model.simulatorPlan.coveragePercent}% covered</span>
            </div>
            <div className="simulator-summary">
              <span>{simulatorIcon(model.simulatorPlan.tone)}</span>
              <div>
                <strong>{model.simulatorPlan.title}</strong>
                <p>{model.simulatorPlan.detail}</p>
              </div>
              {onExportWokwiProject && (
                <button disabled={model.stats.components === 0} onClick={onExportWokwiProject}>
                  <Globe2 size={14} />
                  Export sim
                </button>
              )}
            </div>
            <div className="simulator-meter" aria-label="Simulator coverage">
              <span style={{ width: `${model.simulatorPlan.coveragePercent}%` }} />
            </div>
            <div className="simulator-stats">
              <span>
                <strong>{model.simulatorPlan.supportedParts}</strong>
                exportable
              </span>
              <span>
                <strong>{model.simulatorPlan.virtualTests}</strong>
                bench tests
              </span>
              <span className={model.simulatorPlan.unsupportedParts.length > 0 ? "warning" : ""}>
                <strong>{model.simulatorPlan.unsupportedParts.length}</strong>
                manual
              </span>
            </div>
            <div className="simulator-item-list">
              {model.simulatorPlan.items.slice(0, 4).map((item) => (
                <div className={`simulator-item ${item.tone}`} key={item.id}>
                  {simulatorIcon(item.tone)}
                  <span>
                    <strong>{item.title}</strong>
                    {item.detail}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="circuit-card simulation-control-card test-card">
            <div className="circuit-card-heading">
              <strong role="heading" aria-level={3}>Simulation Controls</strong>
              <span>
                {firmwareBusy
                  ? "Building firmware"
                  : simulationEngine === "firmware" && !firmwareReady
                    ? "Compile required"
                    : runtimeDiagnostics?.isolation === "worker"
                      ? "Worker runtime"
                      : runtimeDiagnostics?.isolation === "main-thread"
                        ? "Safe fallback"
                        : "Starting"}
              </span>
            </div>
            <div className="sim-engine-switch" role="group" aria-label="Simulation engine">
              <button
                type="button"
                className={simulationEngine === "quick" ? "active" : ""}
                aria-pressed={simulationEngine === "quick"}
                onClick={() => onSimulationEngineChange?.("quick")}
              >
                <Sparkles size={15} />
                <span>
                  <strong>Quick preview</strong>
                  <small>Instant block behavior</small>
                </span>
              </button>
              <button
                type="button"
                className={simulationEngine === "firmware" ? "active" : ""}
                aria-pressed={simulationEngine === "firmware"}
                onClick={() => onSimulationEngineChange?.("firmware")}
              >
                <Cpu size={15} />
                <span>
                  <strong>Compiled firmware</strong>
                  <small>Actual Uno HEX</small>
                </span>
              </button>
            </div>
            {simulationEngine === "firmware" ? (
              <div className={`firmware-prepare-card ${firmwareReady ? "ready" : firmwareBusy ? "busy" : runtimeDiagnostics?.status === "error" ? "blocked" : "pending"}`}>
                <span>
                  <strong>
                    {firmwareReady
                      ? runtimeDiagnostics?.artifactOrigin === "cache"
                        ? "Cached firmware restored"
                        : "Firmware verified"
                      : firmwareBusy
                        ? runtimeDiagnostics?.status === "discovering"
                          ? "Checking the local toolchain"
                          : "Compiling Arduino C++"
                        : "Compile the generated sketch"}
                  </strong>
                  <small>
                    {firmwareReady && compiledFirmwareArtifact
                      ? `${runtimeDiagnostics?.artifactOrigin === "cache" ? "Exact cached HEX · upload rechecks toolchain · " : ""}${compiledFirmwareArtifact.manifest.compiler} ${compiledFirmwareArtifact.manifest.compilerVersion} · ${compiledFirmwareArtifact.intelHex.split("\n").filter(Boolean).length} HEX records`
                      : runtimeDiagnostics?.error
                        ? runtimeDiagnostics.error
                        : firmwareCompilerAvailable
                          ? "The local helper returns validated Intel HEX for this exact sketch."
                          : "Start the local helper from Connect & upload first."}
                  </small>
                </span>
                {firmwareReady && "artifactHash" in runtimeDiagnostics && runtimeDiagnostics.artifactHash ? (
                  <code title={runtimeDiagnostics.artifactHash}>{runtimeDiagnostics.artifactHash.slice(0, 12)}</code>
                ) : (
                  <button
                    type="button"
                    disabled={firmwareBusy || !firmwareCompilerAvailable}
                    onClick={() => onPrepareFirmwareSimulation?.()}
                  >
                    <Cpu size={14} />
                    {firmwareBusy ? "Compiling…" : runtimeDiagnostics?.status === "error" ? "Try again" : "Compile firmware"}
                  </button>
                )}
              </div>
            ) : null}
            <div className="sim-control-row">
              {isSimulationRunning ? (
                <button type="button" disabled={runtimeUnavailable} onClick={() => onPauseSimulation?.()}>
                  <Pause size={14} />
                  Pause
                </button>
              ) : (
                <button type="button" disabled={runtimeUnavailable} onClick={() => onRunSimulation?.()}>
                  <Play size={14} />
                  Run
                </button>
              )}
              <button type="button" disabled={runtimeUnavailable} onClick={() => onStepSimulation?.()}>
                <Zap size={14} />
                Step
              </button>
              <button type="button" disabled={runtimeUnavailable} onClick={() => onResetSimulation?.()}>
                <RotateCcw size={14} />
                Reset
              </button>
            </div>
            <label className="sim-speed-row" aria-label="Simulation speed">
              <span>
                Speed
                <output>{`${Math.max(0.25, Math.min(4, simulationSpeed)).toFixed(2).replace(/\.00$/u, "")}×`}</output>
              </span>
              <input
                type="range"
                min={0.25}
                max={4}
                step={0.25}
                value={Math.max(0.25, Math.min(4, simulationSpeed))}
                disabled={runtimeUnavailable}
                onChange={(event) => onSpeedChange?.(Number(event.currentTarget.value))}
              />
            </label>
            <SimulationRuntimeDiagnosticsView diagnostics={runtimeDiagnostics} />
            {runtimeWarnings.length > 0 && (
              <div className="simulation-warnings">
                {runtimeWarnings.slice(-3).map((warning, index) => (
                  <span className="warning-row" key={`${warning}-${index}`}>
                    <AlertTriangle size={12} />
                    {warning}
                  </span>
                ))}
              </div>
            )}
            {boardInputPins.length > 0 ? (
              <div className="board-input-grid">
                {joystickInputGroups.map((group) => (
                  <JoystickInputPad key={group.componentId} group={group} values={runtimePins} onChange={(pin, value) => onSetInput?.(pin, value)} />
                ))}
                {standaloneInputPins.map((entry) => (
                  <BoardInputControl
                    key={entry.target ? `${entry.target.componentId}:${entry.target.key}` : entry.pin}
                    input={entry}
                    value={runtimeBoardInputValue(runtimeSnapshot, entry)}
                    onChange={(value) => onSetInput?.(entry.target ?? entry.pin, value)}
                  />
                ))}
              </div>
            ) : (
              <div className="empty-row">Add connected input pins to test button/analog behavior from the simulation tab.</div>
            )}
          </section>

          {wiring ? (
            <details className="circuit-card wiring-card circuit-pin-map-advanced">
              <summary>
                <span>Advanced pin map</span>
                <small>{wiring.summary.total} assignments</small>
              </summary>
              <div className="circuit-pin-map-content">
                {wiring.connections.length === 0 ? (
                  <div className="empty-row">No pin assignments yet.</div>
                ) : (
                  <div className="wire-rows">
                  {wiring.connections.map((connection) => (
                    <div
                      className={`wire-row ${connection.status} ${connection.boardPinKind}`}
                      key={connection.id}
                      title={`${connection.boardPinLabel} → ${connection.componentLabel} ${connection.wireLabel}${connection.note ? `: ${connection.note}` : ""}`}
                    >
                      {connection.editable ? (
                        <label className={`board-terminal wire-pin-label ${connection.boardPinKind}`}>
                          <input
                            aria-label={`Board pin for ${connection.componentLabel}: ${connection.wireLabel}`}
                            value={connection.boardPinId}
                            list={`wire-pin-options-${connection.id}`}
                            className="wire-pin-input"
                            onChange={(event) =>
                              onUpdateConnectionPin?.(connection.componentId, connection.pinKey, event.target.value)
                            }
                          />
                          <datalist id={`wire-pin-options-${connection.id}`}>
                            {boardPinOptions.map((pin) => (
                              <option key={`${connection.id}-${pin}`} value={pin} />
                            ))}
                          </datalist>
                        </label>
                      ) : (
                        <span className={`board-terminal ${connection.boardPinKind}`}>{connection.boardPinLabel}</span>
                      )}
                      <span className="wire-line" aria-hidden="true">
                        <span />
                      </span>
                      <span className="component-terminal">
                        <strong>{connection.componentLabel}</strong>
                        <small>
                          {connection.wireLabel}: {connection.wireFrom}
                        </small>
                      </span>
                    </div>
                  ))}
                  </div>
                )}
              </div>
            </details>
          ) : null}

          <section className={`circuit-card breadboard-card wiring-card ${model.breadboardPlan.tone}`}>
            <div className="circuit-card-heading">
              <strong>Breadboard Preflight</strong>
              <span>
                {model.breadboardPlan.signalWires + model.breadboardPlan.busWires} signal · {model.breadboardPlan.groundWires} ground
              </span>
            </div>
            <div className="breadboard-summary">
              <span>{breadboardIcon(model.breadboardPlan.tone)}</span>
              <div>
                <strong>{model.breadboardPlan.title}</strong>
                <p>{model.breadboardPlan.detail}</p>
              </div>
            </div>
            <div className="breadboard-stats">
              <span>
                <strong>{model.breadboardPlan.powerWires}</strong>
                power
              </span>
              <span>
                <strong>{model.breadboardPlan.signalWires}</strong>
                signal
              </span>
              <span>
                <strong>{model.breadboardPlan.busWires}</strong>
                bus
              </span>
            </div>
            <div className="breadboard-item-list">
              {model.breadboardPlan.items.slice(0, 5).map((item) => (
                <div className={`breadboard-item ${item.tone}`} key={item.id}>
                  {breadboardIcon(item.tone)}
                  <span>
                    <strong>{item.title}</strong>
                    {item.detail}
                  </span>
                </div>
              ))}
            </div>
            {model.breadboardPlan.simulatorHints.length > 0 && (
              <div className="breadboard-hints" aria-label="Simulator hints">
                {model.breadboardPlan.simulatorHints.map((hint) => (
                  <span key={hint}>{hint}</span>
                ))}
              </div>
            )}
          </section>

          <section className="circuit-card wiring-card">
            <div className="circuit-card-heading">
              <strong>Build Check</strong>
              <span>
                {model.stats.signalWires} signal · {model.stats.powerWires} power
              </span>
            </div>
            <div className="circuit-step-list">
              {model.steps.map((step) => (
                <div className={`circuit-step ${step.state}`} key={step.id}>
                  {stepIcon(step.state)}
                  <span>
                    <strong>{step.label}</strong>
                    {step.detail}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="circuit-card test-card">
            <div className="circuit-card-heading">
              <strong role="heading" aria-level={3}>Run Preview</strong>
              <span>{studioView === "threeD" ? "Simulation controls" : `${model.events.length} beats`}</span>
            </div>
            {studioView === "threeD" ? (
              <div className="virtual-bench-console">
                <button type="button" onClick={() => setShowProgramTrace((current) => !current)}>
                  <Play size={14} />
                  {showProgramTrace ? "Show code block" : "Show program trace"}
                </button>
                <button type="button" onClick={onOpenCode} disabled={!onOpenCode}>
                  <ExternalLink size={14} />
                  Open Arduino code view
                </button>
              </div>
            ) : (
              <div className="circuit-event-list">
                {model.events.length === 0 ? (
                  <div className="empty-row">No code behavior yet.</div>
                ) : (
                  model.events.slice(0, 8).map((event, index) => (
                    <div className={`circuit-event ${event.tone}`} key={event.id}>
                      <em>{index + 1}</em>
                      {eventIcon(event.tone)}
                      <span>
                        <strong>{event.title}</strong>
                        {event.detail}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
              {studioView === "threeD" && (
              <div className="code-trace-block">
                <div className="circuit-card-heading">
                  <strong role="heading" aria-level={4}>Program Trace</strong>
                  <span>{serialEvents.length} serial output event{serialEvents.length === 1 ? "" : "s"}</span>
                </div>
                {showProgramTrace ? (
                  <div className="virtual-event-list">
                    {model.events.map((event) => (
                      <div className="virtual-event-line" key={event.id}>
                        {eventIcon(event.tone)}
                        <p>
                          <strong>{event.title}:</strong> {event.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre className="circuit-code-snippet">
                    <code>{generatedCode ? `${generatedCode.split("\n").slice(0, 12).join("\n")}\n...` : "// Arduino C++ preview unavailable."}</code>
                  </pre>
                )}
              </div>
            )}
          </section>

          <section className="circuit-card test-card">
            <div className="circuit-card-heading">
              <strong role="heading" aria-level={3}>{runtimeDiagnostics?.backend === "avr8js-uno-v1" ? "Sketch Serial" : "Execution Trace"}</strong>
              <span>{latestSerial.length}</span>
            </div>
            <div
              className="circuit-transcript"
              role="log"
              aria-live="polite"
              aria-relevant="additions"
              aria-label={runtimeDiagnostics?.backend === "avr8js-uno-v1" ? "Sketch serial output" : "Execution trace output"}
            >
              {latestSerial.length === 0 ? (
                <div className="empty-row">
                  {runtimeDiagnostics?.backend === "avr8js-uno-v1"
                    ? "No newline-terminated sketch serial output yet."
                    : "No preview execution events yet."}
                </div>
              ) : null}
              {latestSerial.map((line, index) => (
                <span key={`${latestSerialStart + index}-${line}`}>{line}</span>
              ))}
            </div>
          </section>

          {componentStateRows.length > 0 ? (
            <section className="circuit-card test-card">
              <div className="circuit-card-heading">
                <strong role="heading" aria-level={3}>Component States</strong>
                <span>{componentStateRows.length} values</span>
              </div>
              <div className="component-state-grid">
                {componentStateRows.slice(0, 14).map((entry) => (
                  <span key={`${entry.componentId}-${entry.pin}`}>
                    <strong>{entry.componentId}</strong>
                    <small>{entry.pin}</small>
                    <output>{String(entry.value)}</output>
                  </span>
                ))}
              </div>
            </section>
          ) : null}

          {selectedBenchTest ? (
            <section className="circuit-card circuit-card--bench-single test-card">
              <div className="circuit-card-heading">
                <strong>Bench Test</strong>
                <span>{model.benchTests.length} checks</span>
              </div>
              <div className="circuit-bench-list">
                <div className={`circuit-bench-test ${selectedBenchTest.tone}`} key={selectedBenchTest.id}>
                  {benchIcon(selectedBenchTest.tone)}
                  <div className="bench-test-body">
                    <strong>{selectedBenchTest.title}</strong>
                    <small>{selectedBenchTest.setup}</small>
                    <p>{selectedBenchTest.expected}</p>
                    <div className="bench-runtime-source" role="note">
                      <CheckCircle2 size={15} />
                      <span>
                        <strong>Live runtime is the source of truth</strong>
                        Use the board controls and Run or Step above. Read the actual result in Component States and{" "}
                        {runtimeDiagnostics?.backend === "avr8js-uno-v1" ? "Sketch Serial" : "Execution Trace"}.
                      </span>
                    </div>
                    <details className="bench-prediction">
                      <summary>Optional prediction worksheet</summary>
                      <p>These values are a teaching calculator, not output captured from the running sketch.</p>
                      {selectedBenchTest.simulation.controls.length > 0 && (
                        <div className="bench-control-grid">
                          {selectedBenchTest.simulation.controls.map((control) => (
                            <BenchControl
                              control={control}
                              key={control.id}
                              value={selectedValues[control.id] ?? control.defaultValue}
                              onChange={(value) =>
                                setControlState((current) => ({
                                  ...current,
                                  [controlKey(selectedBenchTest.id, control.id)]: value
                                }))
                              }
                            />
                          ))}
                        </div>
                      )}
                      <div className="bench-readout-grid">
                        {(selectedReadings.length > 0 ? selectedReadings : selectedBenchTest.readings).map((reading) => (
                          <BenchReadout key={reading.id} reading={reading} />
                        ))}
                      </div>
                    </details>
                  </div>
                  <small className="bench-test-hint">
                    <ArrowRight size={12} />
                    Pick another behavior to test from the list below.
                  </small>
                </div>
              </div>
              <div className="circuit-bench-picker">
                {model.benchTests.map((test) => (
                  <button
                    type="button"
                    className={selectedBenchTest.id === test.id ? "active" : ""}
                    key={test.id}
                    onClick={() => {
                      setSelectedBenchTestId(test.id);
                    }}
                  >
                    {test.title}
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <section className="circuit-card test-card">
              <div className="circuit-card-heading">
                <strong>Bench Test</strong>
                <span>0 checks</span>
              </div>
              <div className="empty-row">Add a behavior block to get a bench test.</div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
