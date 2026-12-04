import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import {
  AlertTriangle,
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
  LessonStep,
  PinValue,
  ProjectDocument
} from "@abl/block-schema";
import { MAX_VIRTUAL_SERIAL_INPUT_BYTES, type DhtResponseFrame, type HcSr04Measurement, type PendingButtonPulse } from "@abl/avr-simulator";
import type { CircuitRuntimeSnapshot } from "./circuitRuntime";
import type { WiringCanvasConnection, WiringCanvasModel } from "./wiringCanvas";
import { BoardVisual, boardVisualTag } from "./BoardVisual";
import { measureBuzzerTone } from "./buzzerTone";
import BuzzerSignalPanel from "./BuzzerSignalPanel";
import { PinTimingPanel, type PinCaptureExporter } from "./PinTimingPanel";
import { buzzerSignal, dhtWiringIssue, externalLedPaths, idealUnoVoltageDividerNets, lcdWiringIssue, neoPixelWiringIssue, servoSignalIssue, servoSupplyIssue, ultrasonicWiringIssue } from "./electricalSafety";
import { simulatorExerciseEngine } from "./lessonGuide";
import { appendSerialLineEnding, type SerialLineEnding } from "./serialConsole";
import {
  DEFAULT_FIRMWARE_STEP_US,
  FIRMWARE_ADC_SEARCH_LIMIT_US,
  FIRMWARE_BUTTON_PULSE_LEAD_US,
  FIRMWARE_SERIAL_SEARCH_LIMIT_US,
  type FirmwareAdcCondition,
  type FirmwareAdcRunStatus,
  type FirmwareDividerAdjustment,
  type FirmwareDividerSnapshot,
  type FirmwareCircuitRuntimeSnapshot,
  type FirmwareEdgeCondition,
  type FirmwareSerialRunStatus,
  type ServoCommandHistory
} from "./firmwareSimulation/protocol";
import { isLogicHigh, parseRuntimePixelCodes } from "./wokwiVisualModel";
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
  readPendingNumericInput?: (target: RuntimeBoardInputTarget) => number | undefined;
  simulationEngine?: SimulationEngine;
  onSimulationEngineChange?: (engine: SimulationEngine) => void;
  onRestartQuickPreview?: () => void;
  onPrepareFirmwareSimulation?: () => void;
  firmwareCompilerAvailable?: boolean;
  firmwareCompilerBlock?: { checking: boolean; detail: string; recheck: () => void; openSetup?: () => void };
  compiledFirmwareArtifact?: FirmwareArtifact | null;
  firmwareSnapshot?: FirmwareCircuitRuntimeSnapshot;
  simulatorExercises?: LessonStep[];
  selectedSimulatorExercise?: LessonStep;
  onExportPinCapture?: PinCaptureExporter;
  onExportSerialLog?: (contents: string) => void;
  onExportAdcChanges?: (contents: string) => void;
  onExportServoCommands?: (componentId: string, contents: string) => void;
  onExportI2cCapture?: (contents: string) => void;
  onRunToEdge?: (condition: FirmwareEdgeCondition) => void;
  onRunToAdc?: (condition: FirmwareAdcCondition) => void;
  onRunToSerial?: (text: string) => void;
  onQueueSerialText?: (text: string) => Promise<string | undefined>;
  onRestartWithLcdAddress?: (componentId: string, address: number) => void;
  onScheduleButtonPulse?: (pin: string, durationMs: number) => void;
  onScheduleAnalogStep?: (pin: string, value: number, delayMs: number) => void;
  onSetDividerResistance?: (adjustment: FirmwareDividerAdjustment) => Promise<string | undefined>;
  wiring?: WiringCanvasModel;
  boardPinOptions?: string[];
  onRunSimulation?: () => void;
  onPauseSimulation?: () => void;
  onSpeedChange?: (speed: number) => void;
  simulationSpeed?: number;
  isSimulationRunning?: boolean;
  onStepSimulation?: (durationUs?: number) => void;
  onFinishWait?: () => void;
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

const firmwareStepIntervals = [10, 100, DEFAULT_FIRMWARE_STEP_US, 10_000, 100_000] as const;
const virtualTimeFormat = new Intl.NumberFormat(undefined, {maximumFractionDigits: 6});
const adcVoltageFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const ledCurrentFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

function virtualTimeLabel(virtualTimeUs: number) {
  if (virtualTimeUs < 1_000) return `${virtualTimeFormat.format(virtualTimeUs)} µs`;
  if (virtualTimeUs < 1_000_000) return `${virtualTimeFormat.format(virtualTimeUs / 1_000)} ms`;
  return `${virtualTimeFormat.format(virtualTimeUs / 1_000_000)} s`;
}

function AdcChangeLog({ capture, onExport }: {
  capture: FirmwareCircuitRuntimeSnapshot["adcChanges"];
  onExport?: (contents: string) => void;
}) {
  const readings = capture?.readings ?? [];
  return (
    <details className="test-adc-changes test-change-log">
      <summary>ADC change log · {readings.length} retained</summary>
      <p>Records the first conversion on each pin and changes to its result, input, or reference.</p>
      {capture?.truncated && <p>Older changes were discarded.</p>}
      {readings.length > 0 && <table>
        <caption>Latest {Math.min(readings.length, 8)} ADC changes</caption>
        <thead><tr><th scope="col">Time</th><th scope="col">Pin</th><th scope="col">Result</th></tr></thead>
        <tbody>
          {readings.slice(-8).reverse().map(reading => (
            <tr key={reading.completedAtCycle}>
              <td>{virtualTimeLabel(reading.completedAtUs)}</td>
              <td>{reading.pin}</td>
              <td>{reading.value}</td>
            </tr>
          ))}
        </tbody>
      </table>}
      {onExport && <button type="button" disabled={!readings.length} onClick={() => {
        const columns = "pin,cpu_cycle,time_us,adc_value,input_v,reference_v";
        const rows = readings.map(reading => [
          reading.pin, reading.completedAtCycle, reading.completedAtUs, reading.value,
          reading.inputVoltage ?? "", reading.referenceVoltage
        ].join(","));
        onExport([columns, ...rows, ""].join("\n"));
      }}>Export ADC changes CSV</button>}
    </details>
  );
}

function AdcBreakpoint({ result, running, onRun }: {
  result?: FirmwareAdcRunStatus;
  running: boolean;
  onRun: (condition: FirmwareAdcCondition) => void;
}) {
  const [pin, setPin] = useState("A0");
  const [target, setTarget] = useState("1023");
  const value = Number(target);
  const invalid = target === "" || !Number.isInteger(value) || value < 0 || value > 1023;
  const limit = FIRMWARE_ADC_SEARCH_LIMIT_US / 1_000_000;
  return (
    <details className="adc-breakpoint test-change-log">
      <summary>ADC breakpoint</summary>
      <div className="pin-edge-run">
        <label>ADC pin
          <select value={pin} disabled={running} onChange={(event) => setPin(event.currentTarget.value)}>
            {["A0", "A1", "A2", "A3", "A4", "A5"].map((option) => <option key={option}>{option}</option>)}
          </select>
        </label>
        <label>Target reading
          <input type="number" min={0} max={1023} step={1} aria-invalid={invalid} disabled={running}
            value={target} onChange={(event) => setTarget(event.currentTarget.value)} />
        </label>
        <button type="button" aria-disabled={running || invalid}
          onClick={() => { if (!running && !invalid) onRun({ pin, value }); }}>
          Run to ADC value
        </button>
        <output aria-label="ADC breakpoint result">
          {result?.status === "matched"
            ? `Paused on ${result.pin} = ${result.value} at ${virtualTimeLabel(result.atUs)}.`
            : result?.status === "waiting"
              ? `Waiting for ${result.pin} to read ${result.value}.`
              : result?.status === "timeout"
                ? `No conversion matched ${result.pin} = ${result.value} in ${limit} simulated seconds.`
                : `Pauses on a matching conversion, or after ${limit} simulated seconds.`}
        </output>
      </div>
    </details>
  );
}

function ServoCommandLog({ history, onExport }: {
  history?: ServoCommandHistory;
  onExport?: (contents: string) => void;
}) {
  const changes = history?.changes ?? [];
  return (
    <details className="test-servo-changes test-change-log">
      <summary>Servo command log · {changes.length} retained</summary>
      <p>Records the first complete pulse and each change of decoded angle.</p>
      {history?.truncated && <p>Older commands were discarded.</p>}
      {changes.length > 0 && <table>
        <caption>Latest {Math.min(changes.length, 8)} servo commands</caption>
        <thead><tr><th scope="col">Time</th><th scope="col">Angle</th><th scope="col">Pulse width</th></tr></thead>
        <tbody>
          {changes.slice(-8).reverse().map(change => (
            <tr key={change.cycle}>
              <td>{virtualTimeLabel(change.atUs)}</td>
              <td>{change.angle}°</td>
              <td>{Math.round(change.pulseWidthUs)} µs</td>
            </tr>
          ))}
        </tbody>
      </table>}
      {onExport && <button type="button" disabled={!changes.length} onClick={() => {
        const columns = "pin,cpu_cycle,time_us,angle_deg,pulse_width_us";
        const rows = changes.map(({ pin, cycle, atUs, angle, pulseWidthUs }) => [pin, cycle, atUs, angle, pulseWidthUs].join(","));
        onExport([columns, ...rows, ""].join("\n"));
      }}>Export servo commands CSV</button>}
    </details>
  );
}

function i2cAddressLabel(address: number) {
  return `0x${address.toString(16).toUpperCase().padStart(2, "0")}`;
}

function I2cBusReadout({ capture, ready, onExport }: {
  capture?: FirmwareCircuitRuntimeSnapshot["i2cCapture"];
  ready: boolean;
  onExport?: (contents: string) => void;
}) {
  const events = capture?.events ?? [];
  const addresses = events.filter(event => event.type === "address");
  const last = addresses.at(-1);
  return (
    <section className="circuit-card test-card" aria-label="I²C bus">
      <div className="circuit-card-heading"><h3>I²C bus</h3></div>
      <p>{last
        ? `Last address ${i2cAddressLabel(last.address)} · ${last.acknowledged ? "ACK" : "NACK"}`
        : ready ? "Run or step to capture an address." : "Prepare compiled firmware to capture I²C traffic."}</p>
      <details className="i2c-capture test-change-log">
        <summary>I²C capture · {events.length} events</summary>
        <p>ACK means a device answered. NACK means the address went unanswered.</p>
        {Boolean(capture?.droppedEvents) && <p>{capture?.droppedEvents} older I²C events were discarded.</p>}
        {addresses.length > 0 && <table>
          <caption>Latest {Math.min(addresses.length, 8)} address attempts</caption>
          <thead><tr><th scope="col">Time</th><th scope="col">Address</th><th scope="col">Direction</th><th scope="col">Reply</th></tr></thead>
          <tbody>{addresses.slice(-8).reverse().map((address, index) => <tr key={`${address.cycle}-${index}`}>
            <td>{virtualTimeLabel(address.microseconds)}</td>
            <td>{i2cAddressLabel(address.address)}</td>
            <td>{address.direction === "write" ? "Write" : "Read"}</td>
            <td>{address.acknowledged ? "ACK" : "NACK"}</td>
          </tr>)}</tbody>
        </table>}
        {onExport && <button type="button" disabled={!events.length} onClick={() => {
          const columns = "cpu_cycle,time_us,event,address,direction,byte,slave_ack,master_ack,repeated_start";
          const rows = events.map(event => [
            event.cycle, event.microseconds, event.type,
            "address" in event && event.address !== undefined ? i2cAddressLabel(event.address) : "",
            event.type === "address" ? event.direction : "",
            "value" in event ? event.value : "",
            "acknowledged" in event ? Number(event.acknowledged) : "",
            "masterAcknowledged" in event ? Number(event.masterAcknowledged) : "",
            "repeated" in event ? Number(event.repeated) : ""
          ].join(","));
          onExport([columns, ...rows, ""].join("\n"));
        }}>Export I²C capture CSV</button>}
      </details>
    </section>
  );
}

function VirtualSerialInput({ onQueue, receiver, running }: {
  onQueue: (text: string) => Promise<string | undefined>;
  receiver?: FirmwareCircuitRuntimeSnapshot["serialReceiver"];
  running: boolean;
}) {
  const [text, setText] = useState("");
  const [lineEnding, setLineEnding] = useState<SerialLineEnding>("newline");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const transfer = receiver?.message;
  const unavailable = pending || !text || receiver?.enabled === false || Boolean(transfer?.pending);
  let status = receiver?.enabled ? "Ready to receive serial input." : "Run or step the sketch until it calls Serial.begin().";
  if (transfer?.pending) {
    status = running ? "Sending to the virtual Uno…" : `Queued ${transfer.totalBytes} bytes. Run or step to continue.`;
  } else if (transfer) {
    status = transfer.receivedBytes === transfer.totalBytes
      ? `Virtual Uno received ${transfer.receivedBytes} bytes.`
      : `Transfer stopped after ${transfer.receivedBytes} of ${transfer.totalBytes} bytes.`;
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unavailable) return;
    const message = appendSerialLineEnding(text, lineEnding);
    setPending(true);
    try {
      const failure = await onQueue(message);
      setError(failure ?? "");
      if (!failure) setText((current) => current === text ? "" : current);
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="virtual-serial-input test-change-log">
      <summary>Send to sketch</summary>
      <form className="pin-edge-run" onSubmit={(event) => void send(event)}>
        <label>Virtual serial message
          <input type="text" value={text} maxLength={MAX_VIRTUAL_SERIAL_INPUT_BYTES}
            onChange={(event) => {
              setText(event.currentTarget.value);
              setError("");
            }} />
        </label>
        <label>Line ending
          <select value={lineEnding} onChange={(event) => setLineEnding(event.currentTarget.value as SerialLineEnding)}>
            <option value="none">None</option>
            <option value="newline">Newline (LF)</option>
            <option value="carriage-return">Carriage return (CR)</option>
            <option value="both">CR + LF</option>
          </select>
        </label>
        <button type="submit" aria-disabled={unavailable}>Send</button>
        <output aria-label="Virtual serial input status">
          {error || status}
        </output>
      </form>
    </details>
  );
}

function DividerAdjustment({ divider, onApply }: {
  divider: FirmwareDividerSnapshot;
  onApply: (adjustment: FirmwareDividerAdjustment) => Promise<string | undefined>;
}) {
  const { pin, upperOhms, lowerOhms, junctionVolts, queued } = divider;
  const displayedUpper = queued?.upperOhms ?? upperOhms;
  const displayedLower = queued?.lowerOhms ?? lowerOhms;
  const [upper, setUpper] = useState(String(displayedUpper));
  const [lower, setLower] = useState(String(displayedLower));
  const [delayMs, setDelayMs] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestedUpper = Number(upper);
  const requestedLower = Number(lower);
  const invalid = ![requestedUpper, requestedLower].every(value => Number.isFinite(value) && value > 0);
  const unavailable = pending || invalid || (!queued && requestedUpper === upperOhms && requestedLower === lowerOhms);

  useEffect(() => {
    setUpper(String(displayedUpper));
    setLower(String(displayedLower));
    setError("");
  }, [displayedUpper, displayedLower]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unavailable) return;
    setPending(true);
    try {
      setError(await onApply({ pin, upperOhms: requestedUpper, lowerOhms: requestedLower, delayMs }) ?? "");
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="test-change-log">
      <summary>Adjust {pin} divider</summary>
      <form className="pin-edge-run divider-adjustment" onSubmit={(event) => void submit(event)}>
        <label>Upper resistance (Ω)
          <input type="number" step="any" min={0} value={upper} readOnly={pending}
            onChange={(event) => { setUpper(event.currentTarget.value); setError(""); }} />
        </label>
        <label>Lower resistance (Ω)
          <input type="number" step="any" min={0} value={lower} readOnly={pending}
            onChange={(event) => { setLower(event.currentTarget.value); setError(""); }} />
        </label>
        <label>When to apply
          <select value={delayMs} disabled={pending} onChange={(event) => setDelayMs(Number(event.currentTarget.value))}>
            <option value={0}>Now</option>
            {[50, 100, 250, 500, 1_000].map(delay => <option key={delay} value={delay}>After {delay} ms</option>)}
          </select>
        </label>
        <button type="submit" aria-disabled={unavailable}>{delayMs ? "Queue resistance" : "Apply resistance"}</button>
        <output aria-label={`${pin} divider junction`}>
          {error || (invalid ? "Enter two resistances greater than zero." : `Junction ${adcVoltageFormat.format(junctionVolts)} V`)}
        </output>
      </form>
      {queued && <p className="test-readout-note" role="status">
        Resistance change queued for {virtualTimeLabel(queued.atUs)}. Run or step to advance time.
      </p>}
      <p className="test-readout-note">Reset clears queued changes and restores the project resistance values.</p>
    </details>
  );
}

function SerialBreakpoint({ result, running, onRun }: {
  result?: FirmwareSerialRunStatus;
  running: boolean;
  onRun: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const limit = FIRMWARE_SERIAL_SEARCH_LIMIT_US / 1_000_000;
  const unavailable = running || !text.trim();
  return (
    <details className="serial-breakpoint test-change-log">
      <summary>Serial breakpoint</summary>
      <div className="pin-edge-run">
        <label>Line contains
          <input type="text" maxLength={80} disabled={running} value={text}
            onChange={(event) => setText(event.currentTarget.value)} />
        </label>
        <button type="button" aria-disabled={unavailable} onClick={() => { if (!unavailable) onRun(text); }}>
          Run to serial text
        </button>
        <output aria-label="Serial breakpoint result">
          {result?.status === "matched"
            ? `Paused at ${virtualTimeLabel(result.atUs)} on a line containing “${result.text}”.`
            : result?.status === "waiting"
              ? `Waiting for a line containing “${result.text}”.`
              : result?.status === "timeout"
                ? `No line contained “${result.text}” in ${limit} simulated seconds.`
                : `Searches completed lines for up to ${limit} simulated seconds. Capitalization matters.`}
        </output>
      </div>
    </details>
  );
}

function DhtReadout({ label, frame, wiringIssue, ready, faultQueued, onFaultChange }: {
  label: string;
  frame?: DhtResponseFrame;
  wiringIssue?: string;
  ready: boolean;
  faultQueued: boolean;
  onFaultChange: (queued: boolean) => void;
}) {
  return (
    <figure className="dht-readout test-component-readout">
      <figcaption>{label}</figcaption>
      {wiringIssue ? <p className="simulator-wiring-hint">{wiringIssue}</p>
        : !frame ? <p>{ready ? "Waiting for the sketch to request a reading." : "Prepare compiled firmware to inspect DHT responses."}</p>
          : <>
            <dl>
              <div><dt>Sensor and data pin</dt><dd>{frame.type} · {frame.pin}</dd></div>
              <div><dt>Request low time</dt><dd>{virtualTimeFormat.format(frame.requestLowUs)} µs</dd></div>
              <div><dt>Modeled frame (hex)</dt><dd><code>{frame.bytes.map((byte) =>
                byte.toString(16).toUpperCase().padStart(2, "0")).join(" ")}</code></dd></div>
              <div><dt>Response</dt><dd>{frame.complete ? `Ended at ${virtualTimeLabel(frame.completedAtUs)}` : "Frame scheduled"}</dd></div>
              <div><dt>Checksum</dt><dd>{frame.checksumValid ? "Matches data" : "Checksum mismatch"}</dd></div>
            </dl>
            <p className="test-readout-note">The first four bytes encode humidity and temperature. The final byte is the checksum.</p>
          </>}
      {ready && !wiringIssue && <div className="dht-checksum-fault sensor-one-shot">
        <button type="button" className={`bench-toggle ${faultQueued ? "active" : ""}`}
          aria-pressed={faultQueued} onClick={() => onFaultChange(!faultQueued)}>
          Corrupt next checksum
        </button>
        <output>{faultQueued ? "Checksum fault queued." : "Changes the checksum on one frame."}</output>
      </div>}
    </figure>
  );
}

function UltrasonicReadout({ label, measurement, wiringIssue, ready }: {
  label: string;
  measurement?: HcSr04Measurement;
  wiringIssue?: string;
  ready: boolean;
}) {
  const status = measurement?.status;
  const echo = !measurement ? undefined
    : measurement.status === "complete" || measurement.status === "pending" ? measurement : undefined;
  return (
    <figure className="ultrasonic-readout test-component-readout">
      <figcaption>{label}</figcaption>
      {wiringIssue ? <p className="simulator-wiring-hint">{wiringIssue}</p>
        : !measurement ? <p>{ready ? "Waiting for a trigger pulse." : "Prepare compiled firmware to inspect ultrasonic timing."}</p>
          : <>
            <dl>
              <div><dt>Trigger width · {measurement.triggerPin}</dt>
                <dd>{virtualTimeFormat.format(measurement.triggerWidthUs)} µs</dd></div>
              <div><dt>Trigger ended at</dt><dd>{virtualTimeLabel(measurement.triggerCompletedAtUs)}</dd></div>
              {echo && <>
                <div><dt>Target at trigger</dt><dd>{virtualTimeFormat.format(echo.targetDistanceCm)} cm</dd></div>
                <div><dt>Modeled echo width · {measurement.echoPin}</dt><dd>{virtualTimeFormat.format(echo.echoWidthUs)} µs</dd></div>
              </>}
              <div><dt>Echo response</dt><dd>{
                status === "short-trigger" ? "Trigger too short"
                  : status === "suppressed" ? "No echo simulated"
                    : status === "skipped" ? "One echo skipped"
                      : status === "pending" ? "Echo scheduled" : "Echo complete"
              }</dd></div>
            </dl>
            {status === "short-trigger" && <p>The sensor model needs a trigger pulse of at least 10 µs.</p>}
          </>}
    </figure>
  );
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

function ScheduledButtonPress({ label, pressed, pulse, onSchedule }: {
  label: string;
  pressed: boolean;
  pulse?: PendingButtonPulse;
  onSchedule: (durationMs: number) => void;
}) {
  const [durationMs, setDurationMs] = useState(250);
  const disabled = pressed || Boolean(pulse);
  return (
    <div className="scheduled-button-press">
      <label>
        Press duration
        <select aria-label={`Press duration for ${label}`} value={durationMs} disabled={disabled}
          onChange={(event) => setDurationMs(Number(event.target.value))}>
          {[100, 250, 500, 1_000].map((value) => <option key={value} value={value}>{value} ms</option>)}
        </select>
      </label>
      <button type="button" disabled={disabled} onClick={() => onSchedule(durationMs)}>Queue press</button>
      <output>
        {pulse?.phase === "pressed"
          ? "Scheduled press active. The button releases automatically."
          : pulse
            ? `Queued for ${pulse.durationUs / 1_000} ms. The manual button overrides the schedule.`
            : `Starts after ${FIRMWARE_BUTTON_PULSE_LEAD_US / 1_000} ms of simulated time.`}
      </output>
    </div>
  );
}

function canonicalUnoPin(pin: string) {
  if (!/^\d+$/u.test(pin)) return pin;
  const number = Number(pin);
  return number >= 14 ? `A${number - 14}` : `D${number}`;
}

function ScheduledAnalogChange({ pin, pending, onSchedule }: {
  pin: string;
  pending?: NonNullable<FirmwareCircuitRuntimeSnapshot["analogSteps"]>[number];
  onSchedule: (value: number, delayMs: number) => void;
}) {
  const [target, setTarget] = useState("1023");
  const [delayMs, setDelayMs] = useState(250);
  const value = Number(target);
  const invalid = target === "" || !Number.isInteger(value) || value < 0 || value > 1023;
  const unavailable = invalid || Boolean(pending);
  return (
    <details className="scheduled-analog-change">
      <summary>Schedule {pin} change</summary>
      <div className="scheduled-button-press">
        <label>
          Target (0–1023)
          <input type="number" min={0} max={1023} step={1} value={target}
            aria-invalid={invalid}
            onChange={(event) => setTarget(event.currentTarget.value)} />
        </label>
        <label>
          Delay
          <select value={delayMs} onChange={(event) => setDelayMs(Number(event.currentTarget.value))}>
            {[50, 100, 250, 500, 1_000].map((delay) => <option key={delay} value={delay}>{delay} ms</option>)}
          </select>
        </label>
        <button type="button" aria-disabled={unavailable}
          onClick={() => { if (!unavailable) onSchedule(value, delayMs); }}>Queue change</button>
        <output>
          {pending
            ? `Queued ${pending.value} at ${virtualTimeLabel(pending.atUs)}. Moving the slider cancels it.`
            : "The delay advances only while the simulator runs or steps."}
        </output>
      </div>
    </details>
  );
}

export function BoardInputControl({
  input,
  value,
  onChange,
  pulse,
  onSchedule,
  analogSchedule,
  echoMode
}: {
  input: RuntimeBoardInput;
  value?: PinValue;
  onChange: (value: PinValue) => void;
  pulse?: PendingButtonPulse;
  onSchedule?: (durationMs: number) => void;
  analogSchedule?: {
    pending?: NonNullable<FirmwareCircuitRuntimeSnapshot["analogSteps"]>[number];
    onSchedule: (value: number, delayMs: number) => void;
  };
  echoMode?: {
    enabled: boolean;
    skipQueued: boolean;
    onChange: (enabled: boolean) => void;
    onSkipChange: (queued: boolean) => void;
  };
}) {
  const { pin, componentLabel, pinName, control, wiringIssue } = input;
  const label = pinName ? `${componentLabel} · ${pinName}` : componentLabel;

  if (control.kind === "input-pullup") {
    const pressed = pullupButtonPressed(value ?? control.defaultValue);
    const pinLabel = /^\d+$/u.test(pin) ? `D${pin}` : pin;
    return (
      <div className="board-input-pin">
        <span>
          {pin}
          <small>{label}</small>
        </span>
        {wiringIssue ? (
          <p className="simulator-wiring-hint" role="status">
            The pull-up keeps {pinLabel} HIGH. {wiringIssue}
          </p>
        ) : <button
          className={`bench-toggle ${pressed ? "active" : ""}`}
          type="button"
          aria-label={`${label} on ${pin}: ${pressed ? "Pressed" : "Released"}`}
          aria-pressed={pressed}
          onClick={() => onChange(pressed ? control.releasedValue : control.pressedValue)}
        >
          {pressed ? "Pressed" : "Released"}
        </button>}
        {!wiringIssue && onSchedule && <ScheduledButtonPress label={label} pressed={pressed} pulse={pulse} onSchedule={onSchedule} />}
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
    if (wiringIssue) {
      return (
        <div className="board-input-pin">
          <span>{componentLabel}</span>
          <p className="simulator-wiring-hint" role="status">No echo. {wiringIssue}</p>
        </div>
      );
    }
    const numericValue = clampNumeric(value, control.defaultValue, control.max, control.min);
    return (
      <div className="board-ultrasonic-input">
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
            disabled={echoMode?.enabled === false}
            onChange={(event) => onChange(Number(event.currentTarget.value))}
          />
          <output>{numericValue} {control.unit}</output>
        </label>
        {echoMode && (
          <>
            <label className="ultrasonic-echo-toggle">
              <input type="checkbox" checked={!echoMode.enabled} onChange={(event) => echoMode.onChange(!event.currentTarget.checked)} />
              Simulate no echo
            </label>
            <div className="ultrasonic-one-shot sensor-one-shot">
              <button type="button" className={`bench-toggle ${echoMode.skipQueued ? "active" : ""}`}
                disabled={!echoMode.enabled} aria-pressed={echoMode.skipQueued}
                onClick={() => echoMode.onSkipChange(!echoMode.skipQueued)}>
                Skip next echo
              </button>
              <output>{echoMode.skipQueued ? "One echo queued to skip." : "Skips one echo, then resumes."}</output>
            </div>
          </>
        )}
      </div>
    );
  }

  if (control.kind === "component-range") {
    if (wiringIssue) {
      return (
        <div className="board-input-pin">
          <span>{componentLabel}<small>{canonicalUnoPin(pin)}</small></span>
          <p className="simulator-wiring-hint" role="status">
            No sensor response. {wiringIssue}
          </p>
        </div>
      );
    }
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

  if (wiringIssue) {
    return (
      <div className="board-input-pin">
        <span>{pin}<small>{label}</small></span>
        <p className="simulator-wiring-hint" role="status">
          {input.fixedValue !== undefined && `${pin} reads ${input.fixedValue}. `}{wiringIssue}
        </p>
      </div>
    );
  }
  const numericValue = clampNumeric(value, control.defaultValue, control.max);
  return (
    <div className="board-input-pin">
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
      {analogSchedule && <ScheduledAnalogChange pin={canonicalUnoPin(pin)} {...analogSchedule} />}
    </div>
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
  readPendingNumericInput,
  simulationEngine = "quick",
  onSimulationEngineChange,
  onRestartQuickPreview,
  onPrepareFirmwareSimulation,
  firmwareCompilerAvailable = false,
  firmwareCompilerBlock,
  compiledFirmwareArtifact,
  firmwareSnapshot,
  simulatorExercises,
  selectedSimulatorExercise,
  onExportPinCapture,
  onExportSerialLog,
  onExportAdcChanges,
  onExportServoCommands,
  onExportI2cCapture,
  onRunToEdge,
  onRunToAdc,
  onRunToSerial,
  onQueueSerialText,
  onRestartWithLcdAddress,
  onScheduleButtonPulse,
  onScheduleAnalogStep,
  onSetDividerResistance,
  wiring,
  boardPinOptions = [],
  onRunSimulation,
  onPauseSimulation,
  onSpeedChange,
  simulationSpeed = 1,
  isSimulationRunning = false,
  onStepSimulation,
  onFinishWait,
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
  const [captureReset, setCaptureReset] = useState(0);
  const [stepIntervalUs, setStepIntervalUs] = useState(DEFAULT_FIRMWARE_STEP_US);
  const boardInputPins = runtimeInputPins ?? [];
  const runtimePins = runtimeSnapshot?.pinValues ?? {};
  const runtimeSerial = runtimeSnapshot?.serialLog ?? [];
  const runtimeWarnings = runtimeSnapshot?.warnings ?? [];
  const runtimeComponents = runtimeSnapshot?.componentState ?? {};
  const quickFault = simulationEngine === "quick" && runtimeDiagnostics?.status === "error";
  const firmwareBusy = runtimeDiagnostics?.status === "discovering" || runtimeDiagnostics?.status === "compiling";
  const firmwareFault = simulationEngine === "firmware" && runtimeDiagnostics?.status === "error";
  const firmwareInterrupted = firmwareFault && "runtimeInterrupted" in runtimeDiagnostics && runtimeDiagnostics.runtimeInterrupted;
  const firmwareReady = simulationEngine === "firmware" && !firmwareFault &&
    runtimeDiagnostics?.backend === "avr8js-uno-v1" && Boolean(runtimeSnapshot);
  const compilerBlock = firmwareInterrupted ? undefined : firmwareCompilerBlock;
  const showPreviewRecovery = !firmwareReady && (!firmwareCompilerAvailable || firmwareFault);
  const quickPreviewButton = useRef<HTMLButtonElement>(null);
  const compiledFirmwareButton = useRef<HTMLButtonElement>(null);
  const stepButton = useRef<HTMLButtonElement>(null);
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
  const lcds = project.components.filter((component) => component.componentId === "lcd-1602-i2c");
  const showDisplayReadout = focus === "test" && lcds.length > 0;
  const i2cCapture = firmwareReady ? firmwareSnapshot?.i2cCapture : undefined;
  const showI2cReadout = focus === "test" && simulationEngine === "firmware" && (lcds.length > 0 || Boolean(i2cCapture));
  const servos = project.components.filter((component) => component.componentId === "servo");
  const showServoReadout = focus === "test" && servos.length > 0;
  const adcReadings = firmwareReady ? firmwareSnapshot?.adcReadings ?? [] : [];
  const voltageDividers = firmwareReady ? firmwareSnapshot?.voltageDividers ?? [] : [];
  const quickDividers = simulationEngine === "quick" ? Object.entries(runtimeSnapshot?.quickDividers ?? {}) : [];
  const dividerNets = useMemo(() => focus === "test"
    ? idealUnoVoltageDividerNets(project) : undefined,
  [focus, project.boardId, project.components, project.nets]);
  const unavailableQuickDividers = simulationEngine === "quick" && dividerNets && runtimeSnapshot?.quickDividers
    ? [...dividerNets].filter(([id]) => runtimeSnapshot.quickDividers?.[id] === undefined) : [];
  const showQuickDivider = quickDividers.length > 0 || unavailableQuickDividers.length > 0;
  const supplyVoltages = simulationEngine === "quick" ? runtimeSnapshot?.supplyVoltagesByNet
    : firmwareReady ? firmwareSnapshot?.supplyVoltagesByNet : undefined;
  const modeledVoltagesByNet = new Map<string, number>(Object.entries(focus === "test" ? supplyVoltages ?? {} : {}));
  for (const [id, divider] of quickDividers) modeledVoltagesByNet.set(id, divider.junctionVolts);
  if (dividerNets && firmwareSnapshot) {
    for (const [netId, { pin }] of dividerNets) {
      const live = voltageDividers.find(divider => divider.pin === pin);
      if (live && firmwareSnapshot.pinModes[pin] === "input") modeledVoltagesByNet.set(netId, live.junctionVolts);
    }
  }
  const showAdcReadout = focus === "test" && simulationEngine === "firmware" &&
    (voltageDividers.length > 0 || adcReadings.length > 0 || boardInputPins.some(input => input.control.kind === "analog"));
  const pixelReadouts = project.components.filter((component) => component.componentId === "neopixel-strip")
    .map((strip) => ({ strip, wiringIssue: neoPixelWiringIssue(project, strip) }))
    .filter(({ wiringIssue }) => simulationEngine === "firmware" || wiringIssue);
  const showPixelReadout = focus === "test" && pixelReadouts.length > 0;
  const pixelReadoutTitle = simulationEngine === "firmware" ? "NeoPixel frames" : "NeoPixel wiring";
  const ultrasonicSensors = focus === "test" && simulationEngine === "firmware"
    ? project.components.filter((component) => component.componentId === "ultrasonic-hcsr04") : [];
  const dhtSensors = focus === "test" && simulationEngine === "firmware"
    ? project.components.filter((component) => component.componentId === "dht11" || component.componentId === "dht22") : [];
  const showPrimarySerial = showDisplayReadout || ultrasonicSensors.length > 0;
  const ledPaths = useMemo(() => externalLedPaths(project), [project.components, project.nets, project.boardId]);
  const ledReadings = ledPaths.map(({ led, pin, regulatedSupply, issue, currentModel }) => {
    const pinValue = runtimeSnapshot ? (regulatedSupply ? "HIGH" : pin ? runtimePinValue(runtimePins, pin) : undefined) : undefined;
    const drivenLevel = regulatedSupply ? pinValue : pin && simulationEngine === "quick"
      ? runtimePinValue(runtimeSnapshot?.pinOutputs ?? {}, pin)
      : pin && firmwareSnapshot?.pinModes[pin] === "output" ? pinValue : undefined;
    const value = drivenLevel ?? pinValue;
    const lit = value === undefined ? undefined : !issue && isLogicHigh(drivenLevel);
    const digital = drivenLevel === "HIGH" || drivenLevel === "LOW" || typeof drivenLevel === "boolean";
    const currentMa = currentModel && digital
      ? isLogicHigh(drivenLevel) ? 1_000 * Math.max(0, currentModel.supplyVolts - currentModel.forwardVolts) / currentModel.resistanceOhms : 0
      : undefined;
    return { led, pin, issue, value, lit, currentModel, currentMa };
  });
  const visualSnapshot = runtimeSnapshot && ledReadings.length ? {
    ...runtimeSnapshot,
    componentState: {
      ...runtimeComponents,
      ...Object.fromEntries(ledReadings.map(({ led, lit }) => [
        led.id, { ...runtimeComponents[led.id], value: lit === true ? "HIGH" : "LOW" }
      ])),
    },
  } : runtimeSnapshot;
  const componentStateRows = Object.entries(visualSnapshot?.componentState ?? {}).flatMap(([componentId, values]) =>
    Object.entries(values).map(([pin, value]) => ({ componentId, pin, value }))
  );
  const showLedReadout = focus === "test" && ledReadings.length > 0;
  const buzzerReadings = focus === "test"
    ? project.components.filter(part => part.componentId === "buzzer").map(part => {
        const { pin, issue } = buzzerSignal(project, part);
        if (simulationEngine === "quick") {
          const frequencyHz = runtimeComponents[part.id]?.TONEFREQUENCY;
          const tone = typeof frequencyHz === "number" && Number.isFinite(frequencyHz) && frequencyHz > 0
            ? { frequencyHz } : undefined;
          return { part, pin, issue, tone };
        }
        const tone = pin && firmwareReady && firmwareSnapshot ? measureBuzzerTone(firmwareSnapshot, pin) : undefined;
        return { part, pin, issue, tone };
      })
    : [];
  const isCompiledSerial = simulationEngine === "firmware";
  const retainedSerial = firmwareReady ? firmwareSnapshot?.serialEvents : undefined;
  const unfinishedSerial = focus === "test" && firmwareReady
    ? firmwareSnapshot?.partialSerialLine.replace(/[\x00-\x1f\x7f-\x9f]/gu, (byte) =>
        `\\x${byte.charCodeAt(0).toString(16).padStart(2, "0")}`)
    : undefined;
  const serialReadout = (
    <section className="circuit-card test-card">
      <div className="circuit-card-heading">
        <strong role="heading" aria-level={3}>{isCompiledSerial ? "Sketch Serial" : "Execution Trace"}</strong>
        <span>{latestSerial.length < runtimeSerial.length
          ? `${latestSerial.length} of ${runtimeSerial.length} lines`
          : `${latestSerial.length} ${latestSerial.length === 1 ? "line" : "lines"}`}</span>
      </div>
      <div
        className="circuit-transcript"
        role="log"
        tabIndex={0}
        aria-live="polite"
        aria-relevant="additions"
        aria-label={isCompiledSerial ? "Sketch serial output" : "Execution trace output"}
      >
        {latestSerial.length === 0 ? (
          <div className="empty-row">
            {isCompiledSerial
              ? "No newline-terminated sketch serial output yet."
              : "No preview execution events yet."}
          </div>
        ) : null}
        {latestSerial.map((line, index) => (
          <span key={`${latestSerialStart + index}-${line}`}>{line}</span>
        ))}
      </div>
      {unfinishedSerial && (
        <figure className="serial-unfinished">
          <figcaption>Unfinished line · waiting for a newline</figcaption>
          <pre tabIndex={0} aria-label="Unfinished serial output">{unfinishedSerial}</pre>
        </figure>
      )}
      {focus === "test" && simulationEngine === "firmware" && onExportSerialLog && (
        <div className="serial-export">
          <button type="button" disabled={!retainedSerial?.length} onClick={() => {
            if (!retainedSerial?.length) return;
            const lines = retainedSerial.map(({ atUs, cycle, text }) => `[${atUs.toFixed(4)} µs · cycle ${cycle}] ${text}`);
            onExportSerialLog(lines.join("\n") + "\n");
          }}>
            Download serial log
          </button>
        </div>
      )}
      {focus === "test" && firmwareReady && onQueueSerialText && <VirtualSerialInput onQueue={onQueueSerialText}
        receiver={firmwareSnapshot?.serialReceiver} running={Boolean(isSimulationRunning)} />}
      {focus === "test" && firmwareReady && onRunToSerial && <SerialBreakpoint
        result={firmwareSnapshot?.serialRun} running={Boolean(isSimulationRunning)} onRun={onRunToSerial} />}
    </section>
  );

  const canvas = (
    <CircuitLabCanvas
      project={project}
      board={board}
      definitions={definitions}
      runtimeSnapshot={visualSnapshot}
      showWirePinReadings={focus === "test"}
      modeledVoltagesByNet={modeledVoltagesByNet}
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
  );
  const boardId = board?.id ?? project.boardId;
  const hasUnoBuiltInLed = boardId === "arduino-uno" && project.components.some(
    (component) => component.componentId === "led" && component.values?.builtIn === true
  );
  const ledValue = runtimePinValue(runtimePins, "13");
  const boardActive = Boolean(runtimeSnapshot) && !runtimeUnavailable;
  const ledOn = boardActive && isLogicHigh(ledValue);
  const hasLedReading = boardActive && ledValue !== undefined;
  const reportStoppedLed = hasUnoBuiltInLed && hasLedReading && !isSimulationRunning && !runtimeSnapshot?.running;

  return (
    <div className="circuit-panel" data-focus={focus}>
      {focus === "test" ? (
        <header className="test-bench-heading">
          <div><h2>Test your sketch</h2><span>{model.projectName}</span></div>
          <p>Run your program and inspect the virtual board.</p>
        </header>
      ) : (
        <div className="circuit-hero">
          <div>
            <span>{model.projectName}</span>
            <strong role="heading" aria-level={2}>Circuit wiring</strong>
            {hasUnoBuiltInLed && (
              <p className="circuit-built-in-note">
                The Uno’s LED marked L is built into the board and connected to D13. The diagram shows its on-board
                connections. You don’t need jumper wires or a breadboard for this LED.
              </p>
            )}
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
      )}

      {focus === "test" && (
        <div className="test-console">
          <section className="circuit-card simulation-control-card test-card">
            <div className="circuit-card-heading">
              <strong role="heading" aria-level={3}>Simulation Controls</strong>
              <span className={`bench-status ${runtimeTone}`} role="status" aria-live="polite" aria-atomic="true">
                {simulationEngine === "quick" ? "Quick preview" : "Compiled firmware"} · {simulationEngine === "firmware" && !firmwareReady && !firmwareFault && compilerBlock
                  ? compilerBlock.checking ? "Checking compiler" : "Setup needed"
                  : runtimeStatus}
                {reportStoppedLed && <span className="visually-hidden">. Built-in LED D13 is {ledOn ? "on" : "off"}.</span>}
              </span>
            </div>
            <div className="sim-engine-switch" role="group" aria-label="Simulation engine">
              <button
                ref={quickPreviewButton}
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
                ref={compiledFirmwareButton}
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
                <span role="status" aria-atomic="true">
                  <strong>
                    {firmwareReady
                      ? runtimeDiagnostics?.artifactOrigin === "cache"
                        ? "Cached firmware restored"
                        : "Firmware verified"
                      : firmwareInterrupted
                        ? "Firmware simulation stopped"
                        : compilerBlock
                          ? compilerBlock.checking ? "Checking Uno compiler" : "Uno compiler needs attention"
                          : firmwareBusy
                            ? runtimeDiagnostics?.status === "discovering" ? "Checking the local toolchain" : "Compiling Arduino C++"
                            : firmwareFault ? "Firmware could not start" : "Compile the generated sketch"}
                  </strong>
                  <small>
                    {firmwareReady && compiledFirmwareArtifact
                      ? `${runtimeDiagnostics?.artifactOrigin === "cache" ? "Exact cached HEX · upload rechecks toolchain · " : ""}${compiledFirmwareArtifact.manifest.compiler} ${compiledFirmwareArtifact.manifest.compilerVersion} · ${compiledFirmwareArtifact.intelHex.split("\n").filter(Boolean).length} HEX records`
                      : compilerBlock
                        ? compilerBlock.detail
                        : runtimeDiagnostics?.error
                        ? runtimeDiagnostics.error
                        : firmwareCompilerAvailable
                          ? "The local helper returns validated Intel HEX for this exact sketch."
                          : "Start the local helper from Connect & upload first."}
                  </small>
                </span>
                {firmwareReady && "artifactHash" in runtimeDiagnostics && runtimeDiagnostics.artifactHash ? (
                  <code title={runtimeDiagnostics.artifactHash}>{runtimeDiagnostics.artifactHash.slice(0, 12)}</code>
                ) : compilerBlock ? (
                  <button
                    type="button"
                    disabled={compilerBlock.checking || firmwareBusy}
                    onClick={compilerBlock.recheck}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Check Uno compiler
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={firmwareBusy || (!firmwareInterrupted && !firmwareCompilerAvailable)}
                    onClick={() => {
                      if (firmwareInterrupted) compiledFirmwareButton.current?.focus();
                      onPrepareFirmwareSimulation?.();
                    }}
                  >
                    <Cpu size={14} />
                    {firmwareBusy ? "Compiling…" : firmwareInterrupted ? "Restart firmware" : firmwareFault ? "Try again" : "Compile firmware"}
                  </button>
                )}
                {compilerBlock?.openSetup && !firmwareReady && (
                  <button type="button" className="firmware-recovery-action" onClick={compilerBlock.openSetup}>
                    Hardware setup
                  </button>
                )}
                {showPreviewRecovery && onSimulationEngineChange && (
                  <button
                    type="button"
                    className="firmware-recovery-action"
                    onClick={() => {
                      onSimulationEngineChange("quick");
                      quickPreviewButton.current?.focus();
                    }}
                  >
                    <Sparkles size={14} aria-hidden="true" />
                    Switch to Quick preview
                  </button>
                )}
              </div>
            ) : quickFault && onRestartQuickPreview ? (
              <div className="firmware-prepare-card blocked">
                <span>
                  <strong>Quick Preview stopped</strong>
                  <small>Your blocks and wiring are still open.</small>
                </span>
                <button type="button" onClick={() => {
                  quickPreviewButton.current?.focus();
                  onRestartQuickPreview();
                }}>
                  <RotateCcw size={14} aria-hidden="true" />
                  Restart Quick Preview
                </button>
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
              <button ref={stepButton} type="button" disabled={runtimeUnavailable} onClick={() => {
                if (simulationEngine === "firmware") onStepSimulation?.(stepIntervalUs);
                else onStepSimulation?.();
              }}>
                <Zap size={14} />
                Step
              </button>
              <button type="button" disabled={runtimeUnavailable} onClick={() => {
                if (simulationEngine === "firmware") setCaptureReset((count) => count + 1);
                onResetSimulation?.();
              }}>
                <RotateCcw size={14} />
                Reset
              </button>
              {simulationEngine === "quick" && !runtimeUnavailable && !isSimulationRunning &&
                !runtimeSnapshot?.running && (runtimeSnapshot?.delayRemainingMs ?? 0) > 0 && onFinishWait && (
                <button className="finish-sim-wait" type="button" onClick={() => {
                  stepButton.current?.focus();
                  onFinishWait();
                }}>
                  <Clock3 size={14} aria-hidden="true" />
                  Finish wait
                </button>
              )}
            </div>
            {simulationEngine === "firmware" && (
              <div className="sim-step-row">
                <label>Step interval
                  <select value={stepIntervalUs} onChange={(event) => setStepIntervalUs(Number(event.target.value))}>
                    {firmwareStepIntervals.map((durationUs) => (
                      <option key={durationUs} value={durationUs}>{virtualTimeLabel(durationUs)}</option>
                    ))}
                  </select>
                </label>
                <span>Virtual time <strong>{firmwareReady && runtimeDiagnostics
                  ? virtualTimeLabel(runtimeDiagnostics.virtualTimeUs) : "—"}</strong></span>
              </div>
            )}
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
            {boardInputPins.length > 0 && !quickFault ? (
              <div className="board-input-grid">
                {joystickInputGroups.map((group) => (
                  <JoystickInputPad key={group.componentId} group={group} values={runtimePins} onChange={(pin, value) => onSetInput?.(pin, value)} />
                ))}
                {standaloneInputPins.map((entry) => (
                  <BoardInputControl
                    key={entry.target ? `${entry.target.componentId}:${entry.target.key}` : entry.pin}
                    input={entry}
                    value={readPendingNumericInput?.(entry.target ?? entry.pin) ?? runtimeBoardInputValue(runtimeSnapshot, entry)}
                    onChange={(value) => onSetInput?.(entry.target ?? entry.pin, value)}
                    echoMode={firmwareReady && entry.control.kind === "ultrasonic-distance" ? {
                      enabled: runtimeComponents[entry.componentId]?.echoEnabled !== false,
                      skipQueued: firmwareSnapshot?.ultrasonicEchoSkips?.includes(entry.componentId) ?? false,
                      onChange: (enabled) => onSetInput?.({ kind: "component", componentId: entry.componentId, key: "echoEnabled" }, enabled),
                      onSkipChange: (queued) => onSetInput?.({ kind: "component", componentId: entry.componentId, key: "skipNextEcho" }, queued)
                    } : undefined}
                    pulse={firmwareReady ? firmwareSnapshot?.buttonPulses?.find((pulse) => pulse.pin === canonicalUnoPin(entry.pin)) : undefined}
                    onSchedule={firmwareReady && onScheduleButtonPulse && !entry.target
                      ? (durationMs) => onScheduleButtonPulse(entry.pin, durationMs)
                      : undefined}
                    analogSchedule={firmwareReady && onScheduleAnalogStep && !entry.target && /^A[0-5]$/u.test(entry.pin)
                      ? {
                          pending: firmwareSnapshot?.analogSteps?.find((step) => step.pin === entry.pin),
                          onSchedule: (value, delayMs) => onScheduleAnalogStep(entry.pin, value, delayMs)
                        }
                      : undefined}
                  />
                ))}
              </div>
            ) : null}
          </section>
          <section className="board-monitor" aria-label="Simulated board output">
            <header><span>Virtual board</span><h3>{model.boardName}</h3></header>
            {boardVisualTag(boardId) && (
              <div className="board-monitor-reading" data-lit={ledOn}>
                <i aria-hidden="true" /><span>Built-in LED <small>D13</small></span>
                <strong>{hasLedReading ? ledOn ? "On" : "Off" : "No reading"}</strong>
              </div>
            )}
            <div className="board-monitor-stage" aria-hidden="true">
              <BoardVisual boardId={boardId} led13={ledOn} />
            </div>
          </section>
        </div>
      )}

      {focus === "test" && simulatorExercises?.filter((exercise) => simulatorExerciseEngine(exercise.action) === simulationEngine).map((exercise, index, visible) => (
        <details className="test-simulator-exercise" key={`${exercise.title}-${index}`}
          open={exercise === (visible.find((candidate) => candidate === selectedSimulatorExercise) ?? visible[0])}>
          <summary>{exercise.title}</summary>
          <div>
            <p>{exercise.detail}</p>
            {exercise.checklist?.length ? (
              <ol>{exercise.checklist.map((item) => <li key={item}>{item}</li>)}</ol>
            ) : null}
          </div>
        </details>
      ))}

      {(showPrimarySerial || showAdcReadout || showQuickDivider || showServoReadout || showPixelReadout || showLedReadout || dhtSensors.length > 0 || showI2cReadout || buzzerReadings.length > 0) && (
        <div className="test-readouts">
          {showDisplayReadout && <section className="circuit-card test-card" aria-label="LCD output">
            <div className="circuit-card-heading">
              <h3>LCD output</h3>
            </div>
            {lcds.map(({ id, label }) => {
              const wiringIssue = lcdWiringIssue(project, id);
              const lcdState = runtimeComponents[id];
              const text = lcdState?.lastText ?? lcdState?.LASTTEXT;
              const addresses = firmwareReady ? firmwareSnapshot?.lcdAddresses : undefined;
              const address = addresses?.[id];
              const reserved = new Set(Object.entries(addresses ?? {}).flatMap(([otherId, other]) =>
                otherId === id ? [] : [other.configured, other.device]));
              return (
                <figure className="test-lcd-readout" key={id}>
                  <figcaption>{label}</figcaption>
                  {wiringIssue ? (
                    <p className="simulator-wiring-hint" role="status">Display unavailable. {wiringIssue}</p>
                  ) : (
                    <pre aria-live="polite" aria-atomic="true">{typeof text === "string" && text.trim() ? text : "No text written yet."}</pre>
                  )}
                  {!wiringIssue && address && onRestartWithLcdAddress && (
                    <div className="lcd-address-test">
                      <fieldset disabled={isSimulationRunning}>
                        <legend>Virtual LCD address</legend>
                        {[...new Set([address.configured, 0x27, 0x3f])].map((option) => (
                          <label key={option}>
                            <input type="radio" name={`lcd-address-${id}`} value={option} checked={address.device === option}
                              disabled={reserved.has(option)} onChange={() => {
                                setCaptureReset((count) => count + 1);
                                onRestartWithLcdAddress(id, option);
                              }} />
                            {i2cAddressLabel(option)}{option === address.configured ? " (project)" : ""}
                          </label>
                        ))}
                      </fieldset>
                      <p className="test-readout-note">{
                        isSimulationRunning ? "Pause to change the address."
                          : "Changing the address restarts the simulation and clears the capture."
                      } Reset restores the project address.</p>
                    </div>
                  )}
                </figure>
              );
            })}
          </section>}
          {showAdcReadout && <section className="circuit-card test-card" aria-label="ADC readings">
            <div className="circuit-card-heading"><h3>ADC readings</h3></div>
            {adcReadings.length ? [...adcReadings].sort((left, right) => left.pin.localeCompare(right.pin)).map(reading => (
              <figure className="test-component-readout" key={reading.pin}>
                <figcaption>{reading.pin}</figcaption>
                <dl>
                  <div><dt>Last conversion</dt><dd>{reading.value}</dd></div>
                  <div><dt>Modeled input</dt><dd>{reading.inputVoltage === undefined
                    ? "No analog input supplied"
                    : `${adcVoltageFormat.format(reading.inputVoltage)} V`}</dd></div>
                  <div><dt>Reference</dt><dd>{adcVoltageFormat.format(reading.referenceVoltage)} V</dd></div>
                  <div><dt>Completed at</dt><dd>{virtualTimeLabel(reading.completedAtUs)}</dd></div>
                </dl>
              </figure>
            )) : <p>{firmwareReady
              ? "Run or step until the sketch reads an analog pin."
              : "Prepare compiled firmware to capture ADC readings."}</p>}
            {onSetDividerResistance && voltageDividers.map(divider => (
              firmwareSnapshot?.pinModes[divider.pin] === "input"
                ? <DividerAdjustment key={divider.pin} divider={divider} onApply={onSetDividerResistance} />
                : <p key={divider.pin} className="test-readout-note">
                    Set {divider.pin} to INPUT to measure the unloaded divider.
                  </p>
            ))}
            <AdcChangeLog capture={firmwareReady ? firmwareSnapshot?.adcChanges : undefined} onExport={onExportAdcChanges} />
            {firmwareReady && onRunToAdc && <AdcBreakpoint result={firmwareSnapshot?.adcRun}
              running={Boolean(isSimulationRunning)} onRun={onRunToAdc} />}
          </section>}
          {showQuickDivider && onSetDividerResistance && <section className="circuit-card test-card" aria-label="Voltage divider">
            <div className="circuit-card-heading"><h3>Voltage divider</h3></div>
            {quickDividers.map(([id, divider]) => (
              <DividerAdjustment key={id} divider={divider} onApply={onSetDividerResistance} />
            ))}
            {unavailableQuickDividers.map(([id, { pin }]) => (
              <p key={id} className="test-readout-note">Set {pin} to INPUT to measure the unloaded divider.</p>
            ))}
          </section>}
          {showServoReadout && <section className="circuit-card test-card" aria-label="Servo commands">
            <div className="circuit-card-heading"><h3>Servo commands</h3></div>
            {servos.map((servo) => {
              const { id, label } = servo;
              const supplyIssue = servoSupplyIssue(project, id);
              const signalIssue = servoSignalIssue(project, servo);
              const wiringIssue = supplyIssue ?? signalIssue;
              const compiled = simulationEngine === "firmware";
              const state = !compiled || firmwareReady ? runtimeComponents[id] : undefined;
              const angle = state?.angle ?? state?.ANGLE;
              const pulseWidth = state?.pulseWidthUs;
              const commandHistory = firmwareReady ? firmwareSnapshot?.servoCommandHistory?.[id] : undefined;
              const changedAt = commandHistory?.changes.at(-1)?.atUs;
              return (
                <figure className="servo-command test-component-readout" key={id}>
                  <figcaption>{label}</figcaption>
                  <dl>
                    <div>
                      <dt>Command angle</dt>
                      <dd aria-live="polite" aria-atomic="true">{
                        supplyIssue ? "Servo unpowered" : signalIssue ? "Signal disconnected" : typeof angle === "number" ? `${angle}°`
                          : compiled ? "Waiting for a pulse" : "Waiting for a command"
                      }</dd>
                    </div>
                    {compiled && <div>
                      <dt>Pulse width</dt>
                      <dd>{!wiringIssue && typeof pulseWidth === "number" ? `${Math.round(pulseWidth)} µs` : "—"}</dd>
                    </div>}
                    {compiled && <div>
                      <dt>Angle changed at</dt>
                      <dd>{!wiringIssue && changedAt !== undefined ? virtualTimeLabel(changedAt) : "—"}</dd>
                    </div>}
                  </dl>
                  {compiled && !wiringIssue && changedAt !== undefined && <p className="test-readout-note">
                    Time at the end of the first pulse with this angle.
                  </p>}
                  {compiled && !wiringIssue && <ServoCommandLog history={commandHistory}
                    onExport={onExportServoCommands ? (contents) => onExportServoCommands(id, contents) : undefined} />}
                  {wiringIssue && <p className="simulator-wiring-hint">{wiringIssue}</p>}
                </figure>
              );
            })}
          </section>}
          {showPixelReadout && <section className="circuit-card test-card" aria-label={pixelReadoutTitle}>
            <div className="circuit-card-heading"><h3>{pixelReadoutTitle}</h3></div>
            {pixelReadouts.map(({ strip: { id, label }, wiringIssue }) => {
              const pixels = parseRuntimePixelCodes(firmwareReady ? runtimeComponents[id]?.neopixelPixels : undefined);
              return (
                <figure className="pixel-frame" key={id}>
                  <figcaption>{label}</figcaption>
                  {wiringIssue ? (
                    <p className="simulator-wiring-hint" role="status">Strip unavailable. {wiringIssue}</p>
                  ) : pixels ? (
                    <ol role="list" className="pixel-frame-grid">
                      {pixels.map((color, index) => (
                        <li key={index}>
                          <span className="pixel-frame-swatch" style={{ backgroundColor: color }} aria-hidden="true" />
                          <span>Pixel {index + 1}</span>
                          <code>{color}</code>
                        </li>
                      ))}
                    </ol>
                  ) : <p>Waiting for a complete frame.</p>}
                </figure>
              );
            })}
          </section>}
          {buzzerReadings.length > 0 && <BuzzerSignalPanel key={simulationEngine} mode={simulationEngine}
            readings={buzzerReadings}
            prepared={firmwareReady} running={Boolean(isSimulationRunning)} />}
          {showLedReadout && <section className="circuit-card test-card" aria-label="External LEDs">
            <div className="circuit-card-heading"><h3>External LEDs</h3></div>
            {ledReadings.map(({ led, pin, issue, value, lit, currentModel, currentMa }) => (
              <figure className="test-component-readout" key={led.id}>
                <figcaption>{led.label}</figcaption>
                <dl>
                  <div>
                    <dt>{pin ? `${pin} signal` : "Board signal"}</dt>
                    <dd>{value === undefined ? "No reading" : isLogicHigh(value) ? "HIGH" : "LOW"}</dd>
                  </div>
                  <div>
                    <dt>LED</dt>
                    <dd>{issue ? "Off · check wiring" : lit === undefined ? "No reading" : lit ? "On" : "Off"}</dd>
                  </div>
                  {currentModel && <div>
                    <dt>Estimated current</dt>
                    <dd>{currentMa === undefined ? "No reading" : `${ledCurrentFormat.format(currentMa)} mA`}</dd>
                  </div>}
                </dl>
                {currentModel && <p>{currentModel.resistanceOhms} Ω in series. Model assumes a {currentModel.forwardVolts} V LED drop.</p>}
                {issue && <p className="simulator-wiring-hint">{issue}</p>}
              </figure>
            ))}
          </section>}
          {showI2cReadout && <I2cBusReadout capture={i2cCapture} ready={firmwareReady} onExport={onExportI2cCapture} />}
          {dhtSensors.length > 0 && <section className="circuit-card test-card" aria-label="DHT response">
            <div className="circuit-card-heading"><h3>DHT response</h3></div>
            {dhtSensors.map((sensor) => <DhtReadout key={sensor.id} label={sensor.label}
              frame={firmwareReady ? firmwareSnapshot?.dhtResponseFrames?.[sensor.id] : undefined}
              wiringIssue={dhtWiringIssue(project, sensor)} ready={firmwareReady}
              faultQueued={firmwareSnapshot?.dhtChecksumFaults?.includes(sensor.id) ?? false}
              onFaultChange={(queued) => onSetInput?.({ kind: "component", componentId: sensor.id, key: "corruptNextDhtChecksum" }, queued)} />)}
          </section>}
          {ultrasonicSensors.length > 0 && <section className="circuit-card test-card" aria-label="Ultrasonic timing">
            <div className="circuit-card-heading"><h3>Ultrasonic timing</h3></div>
            {ultrasonicSensors.map((sensor) => <UltrasonicReadout key={sensor.id} label={sensor.label}
              measurement={firmwareReady ? firmwareSnapshot?.ultrasonicMeasurements?.[sensor.id] : undefined}
              wiringIssue={ultrasonicWiringIssue(project, sensor)} ready={firmwareReady} />)}
          </section>}
          {showPrimarySerial && serialReadout}
        </div>
      )}

      {focus === "test" && simulationEngine === "firmware" && (
        <PinTimingPanel
          snapshot={firmwareReady ? firmwareSnapshot : undefined}
          captureKey={`${compiledFirmwareArtifact?.requestId ?? ""}:${captureReset}`}
          onExport={onExportPinCapture}
          running={isSimulationRunning}
          onRunToEdge={onRunToEdge}
        />
      )}

      <div className="circuit-workbench circuit-workbench-direct">
        {focus === "test" ? (
          <details className="test-circuit-details">
            <summary>Circuit diagram and wiring tools</summary>
            {canvas}
          </details>
        ) : canvas}

        <aside className="circuit-guidance">
          {focus === "test" && (
            <details className="test-runtime-details">
              <summary>Runtime diagnostics</summary>
              <SimulationRuntimeDiagnosticsView diagnostics={runtimeDiagnostics} />
            </details>
          )}
          <section className={`circuit-card simulator-card ${model.simulatorPlan.tone}`}>
            <div className="circuit-card-heading">
              <strong role="heading" aria-level={3}>Circuit checks</strong>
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

          {!showPrimarySerial && serialReadout}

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
                <span>{model.benchTests.length} {model.benchTests.length === 1 ? "check" : "checks"}</span>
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
                        {selectedBenchTest.simulation.metadata.fixedCounts !== undefined
                          ? "Use Run or Step above. Read the actual count in "
                          : "Use the board controls and Run or Step above. Read the actual result in Component States and "}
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
                </div>
              </div>
              {model.benchTests.length > 1 && <div className="circuit-bench-picker">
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
              </div>}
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
