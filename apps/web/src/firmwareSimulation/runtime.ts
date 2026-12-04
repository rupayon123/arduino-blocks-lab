import {
  DhtSensorPeripheral,
  HC_SR04_DEFAULT_DISTANCE_CM,
  HcSr04Peripheral,
  UNO_CLOCK_HZ,
  UnoFirmwareRuntime,
  type DhtSensorType,
  type FirmwareGpioEvent,
  type FirmwarePeripheral,
  type FirmwarePinMode,
  type UnoFirmwareSnapshot,
} from "@abl/avr-simulator";
import type {
  CircuitConnection,
  ComponentInstance,
  PinValue,
  ProjectDocument,
} from "@abl/block-schema";
import {
  MAX_FIRMWARE_SIMULATION_ADVANCE_US,
  createFirmwareSimulationCapabilityReport,
} from "./capabilities";
import { dhtWiringIssue, dividerJunctionVoltage, idealUnoAnalogSupplyNets, idealUnoVoltageDividers, type UnoVoltageDivider, lcdWiringIssue, neoPixelWiringIssue, servoSignalIssue, servoSupplyIssue, ultrasonicWiringIssue, unoAnalogPin } from "../electricalSafety";
import {
  FIRMWARE_EDGE_SEARCH_LIMIT_US,
  FIRMWARE_ADC_SEARCH_LIMIT_US,
  FIRMWARE_SERIAL_SEARCH_LIMIT_US,
  FIRMWARE_BUTTON_PULSE_LEAD_US,
  type FirmwareEdgeCondition,
  type FirmwareEdgeRunStatus,
  type FirmwareAdcCondition,
  type FirmwareAdcRunStatus,
  type FirmwareDividerAdjustment,
  type FirmwareSerialRunStatus,
  type FirmwareCircuitRuntimeSnapshot,
  type FirmwareSimulationCapabilityReport,
  type FirmwareSimulationIsolation,
  type PreparedFirmwareSimulationSessionConfig,
  type ServoCommandChange,
} from "./protocol";
import { Pcf8574Lcd1602Peripheral } from "./lcd1602Peripheral";

type ComponentBinding = {
  componentId: string;
  componentPin: string;
  boardPin: string;
};

type ServoPulseTracker = {
  componentId: string;
  transitionPin: string | undefined;
  risingAtUs: number | undefined;
  angle: number | undefined;
  pulseWidthUs?: number;
  changes: ServoCommandChange[];
  truncated: boolean;
};

type NeoPixelColor = {
  red: number;
  green: number;
  blue: number;
};

type NeoPixelPulseTracker = {
  componentId: string;
  boardPin: string | undefined;
  transitionPin: string | undefined;
  pixelCount: number;
  expectedBitCount: number;
  frameBits: number[];
  completedFrame: NeoPixelColor[] | undefined;
  acceptingFrame: boolean;
  invalidUntilReset: boolean;
  risingCycle: number | undefined;
  pendingBit: 0 | 1 | undefined;
  pendingRiseCycle: number | undefined;
  lowSinceCycle: number;
  lastTransitionCycle: number | undefined;
};

type DhtPeripheralTracker = {
  componentId: string;
  type: DhtSensorType;
  initialHumidity: number;
  initialTemperatureC: number;
  humidity: number;
  temperatureC: number;
  peripheral: DhtSensorPeripheral;
};

type LcdPeripheralTracker = {
  componentId: string;
  configuredAddress: number;
  peripheral?: Pcf8574Lcd1602Peripheral;
};

type HcSr04PeripheralTracker = {
  componentId: string;
  initialDistanceCm: number;
  distanceCm: number;
  peripheral?: HcSr04Peripheral;
  echoEnabled: boolean;
};

type ProjectPeripherals = {
  peripherals: FirmwarePeripheral[];
  dhtTrackers: DhtPeripheralTracker[];
  hcSr04Trackers: HcSr04PeripheralTracker[];
  lcdTrackers: LcdPeripheralTracker[];
};

const ARDUINO_SERVO_MIN_PULSE_US = 544;
const ARDUINO_SERVO_MAX_PULSE_US = 2_400;
const SERVO_PULSE_JITTER_TOLERANCE_US = 32;
const MAX_RETAINED_SERVO_COMMANDS = 256;
const NEOPIXEL_MAX_PIXELS = 64;
const NEOPIXEL_DEFAULT_PIXELS = 8;
const NEOPIXEL_BITS_PER_PIXEL = 24;
const NEOPIXEL_RESET_US = 300;
const NEOPIXEL_RESET_CYCLES = Math.round(
  (NEOPIXEL_RESET_US / 1_000_000) * UNO_CLOCK_HZ,
);
const NEOPIXEL_BIT_PERIOD_CYCLES = 20;
const NEOPIXEL_ZERO_HIGH_CYCLES = 5;
const NEOPIXEL_ONE_HIGH_CYCLES = 13;
const NEOPIXEL_INSTRUCTION_JITTER_CYCLES = 2;

export class CompiledUnoFirmwareRuntime {
  private readonly firmware: UnoFirmwareRuntime;
  private readonly project: ProjectDocument;
  private readonly capabilities: FirmwareSimulationCapabilityReport;
  private readonly bindings: ComponentBinding[];
  private readonly configuredDividers: readonly UnoVoltageDivider[];
  private readonly analogSupplyInputs: ReadonlyMap<string, number>;
  private readonly analogSupplyNets: ReturnType<typeof idealUnoAnalogSupplyNets>;
  private readonly dividerInputs = new Map<string, UnoVoltageDivider>();
  private readonly queuedDividerInputs = new Map<string, { divider: UnoVoltageDivider; atUs: number }>();
  private readonly servoPulseTrackers: ServoPulseTracker[];
  private readonly neoPixelPulseTrackers: NeoPixelPulseTracker[];
  private readonly dhtTrackers: DhtPeripheralTracker[];
  private readonly hcSr04Trackers: HcSr04PeripheralTracker[];
  private readonly lcdTrackers: LcdPeripheralTracker[];
  private running = false;
  private virtualTimeUs = 0;
  private edgeRun?: FirmwareEdgeRunStatus;
  private adcRun?: FirmwareAdcRunStatus;
  private serialRun?: FirmwareSerialRunStatus;
  private breakpointDeadlineUs = 0;

  constructor(
    config: PreparedFirmwareSimulationSessionConfig,
    isolation: FirmwareSimulationIsolation,
  ) {
    assertSupportedSession(config);
    this.project = config.project;
    this.capabilities = createFirmwareSimulationCapabilityReport(isolation);
    this.bindings = collectComponentBindings(config.project);
    this.configuredDividers = idealUnoVoltageDividers(this.project);
    this.analogSupplyNets = idealUnoAnalogSupplyNets(this.project);
    this.analogSupplyInputs = new Map([...this.analogSupplyNets.values()].map(({ pin, voltage }) => [pin, voltage]));
    this.servoPulseTrackers = collectServoPulseTrackers(
      config.project,
      this.bindings,
    );
    this.neoPixelPulseTrackers = collectNeoPixelPulseTrackers(
      config.project,
      this.bindings,
    );
    const projectPeripherals = collectProjectPeripherals(
      config.project,
      this.bindings,
    );
    this.dhtTrackers = projectPeripherals.dhtTrackers;
    this.hcSr04Trackers = projectPeripherals.hcSr04Trackers;
    this.lcdTrackers = projectPeripherals.lcdTrackers;
    this.firmware = new UnoFirmwareRuntime(config.artifact.intelHex, {
      peripherals: [
        ...projectPeripherals.peripherals,
        ...(this.servoPulseTrackers.some((tracker) => tracker.transitionPin) ? [{
          connect: (host) => host.onGpioChange((event) => observeServoGpio(this.servoPulseTrackers, event)),
        } satisfies FirmwarePeripheral] : []),
      ],
      capturePinTiming: true,
    });
    this.applyCircuitAnalogInputs();
  }

  private applyCircuitAnalogInputs(): void {
    this.dividerInputs.clear();
    this.queuedDividerInputs.clear();
    for (const [pin, voltage] of this.analogSupplyInputs) {
      this.firmware.setAnalogInputVoltage(pin, voltage);
    }
    for (const divider of this.configuredDividers) {
      this.dividerInputs.set(divider.pin, divider);
      this.firmware.setAnalogInputVoltage(divider.pin, dividerJunctionVoltage(divider));
    }
  }

  setDividerResistance({ pin, upperOhms, lowerOhms, delayMs = 0 }: FirmwareDividerAdjustment): FirmwareCircuitRuntimeSnapshot {
    const current = this.dividerInputs.get(pin);
    if (!current) throw new RangeError("Select an analog input with a wired voltage divider.");
    if (![upperOhms, lowerOhms].every((value) => Number.isFinite(value) && value > 0)) {
      throw new RangeError("Both resistances must be greater than zero.");
    }
    const next = { ...current, upperOhms, lowerOhms };
    const voltage = dividerJunctionVoltage(next);
    if (delayMs === 0) {
      this.firmware.setAnalogInputVoltage(pin, voltage);
      this.queuedDividerInputs.delete(pin);
      this.dividerInputs.set(pin, next);
    } else {
      const atUs = this.firmware.scheduleAnalogVoltageStep(pin, voltage, delayMs);
      this.queuedDividerInputs.set(pin, { divider: next, atUs });
    }
    return this.snapshot();
  }

  run(): FirmwareCircuitRuntimeSnapshot {
    if (this.edgeRun?.status === "waiting") this.firmware.clearPinTransition();
    if (this.adcRun?.status === "waiting") this.firmware.clearAdcReading();
    if (this.serialRun?.status === "waiting") this.firmware.clearSerialLine();
    this.edgeRun = undefined;
    this.adcRun = undefined;
    this.serialRun = undefined;
    this.running = true;
    return this.snapshot();
  }

  runToEdge(condition: FirmwareEdgeCondition): FirmwareCircuitRuntimeSnapshot {
    this.firmware.armPinTransition(condition.pin, condition.value);
    this.adcRun = undefined;
    this.serialRun = undefined;
    this.edgeRun = { ...condition, status: "waiting" };
    this.breakpointDeadlineUs = this.virtualTimeUs + FIRMWARE_EDGE_SEARCH_LIMIT_US;
    this.running = true;
    return this.snapshot();
  }

  runToAdc(condition: FirmwareAdcCondition): FirmwareCircuitRuntimeSnapshot {
    const pin = condition.pin.trim().toUpperCase();
    if (!/^A[0-5]$/u.test(pin)) throw new RangeError("ADC breakpoint pin must be A0 through A5");
    this.firmware.armAdcReading(pin, condition.value);
    this.edgeRun = undefined;
    this.serialRun = undefined;
    this.adcRun = { pin, value: condition.value, status: "waiting" };
    this.breakpointDeadlineUs = this.virtualTimeUs + FIRMWARE_ADC_SEARCH_LIMIT_US;
    this.running = true;
    return this.snapshot();
  }

  runToSerial(text: string): FirmwareCircuitRuntimeSnapshot {
    this.firmware.armSerialLine(text);
    this.edgeRun = undefined;
    this.adcRun = undefined;
    this.serialRun = { text, status: "waiting" };
    this.breakpointDeadlineUs = this.virtualTimeUs + FIRMWARE_SERIAL_SEARCH_LIMIT_US;
    this.running = true;
    return this.snapshot();
  }

  pause(): FirmwareCircuitRuntimeSnapshot {
    if (this.edgeRun?.status === "waiting") {
      this.firmware.clearPinTransition();
      this.edgeRun = undefined;
    }
    if (this.adcRun?.status === "waiting") {
      this.firmware.clearAdcReading();
      this.adcRun = undefined;
    }
    if (this.serialRun?.status === "waiting") {
      this.firmware.clearSerialLine();
      this.serialRun = undefined;
    }
    this.running = false;
    return this.snapshot();
  }

  reset(): FirmwareCircuitRuntimeSnapshot {
    for (const tracker of this.lcdTrackers) tracker.peripheral?.setAddress(tracker.configuredAddress);
    return this.restartFirmware();
  }

  restartWithLcdAddress(componentId: string, address: number): FirmwareCircuitRuntimeSnapshot {
    const tracker = this.lcdTrackers.find((candidate) => candidate.componentId === componentId);
    if (!tracker?.peripheral) throw new RangeError(`Unknown wired I²C display: ${componentId}`);
    if (this.lcdTrackers.some((other) => other !== tracker && other.peripheral &&
        (other.configuredAddress === address || other.peripheral.address === address))) {
      throw new RangeError("This I²C address is already assigned to another display");
    }
    tracker.peripheral.setAddress(address);
    return this.restartFirmware();
  }

  private restartFirmware(): FirmwareCircuitRuntimeSnapshot {
    this.edgeRun = undefined;
    this.adcRun = undefined;
    this.serialRun = undefined;
    this.running = false;
    this.virtualTimeUs = 0;
    resetServoPulseTrackers(this.servoPulseTrackers);
    resetNeoPixelPulseTrackers(this.neoPixelPulseTrackers);
    resetDhtTrackers(this.dhtTrackers);
    resetHcSr04Trackers(this.hcSr04Trackers);
    this.firmware.reset();
    this.applyCircuitAnalogInputs();
    return this.snapshot();
  }

  advanceMicroseconds(durationUs: number): FirmwareCircuitRuntimeSnapshot {
    validateAdvance(durationUs);
    if (!this.running) return this.snapshot();
    const advanceUs = this.edgeRun?.status === "waiting" || this.adcRun?.status === "waiting" || this.serialRun?.status === "waiting"
      ? Math.min(durationUs, this.breakpointDeadlineUs - this.virtualTimeUs)
      : durationUs;
    const snapshot = this.firmware.advanceMicroseconds(advanceUs);
    if (!this.firmware.matchedPinTransition && !this.firmware.matchedAdcReading && !this.firmware.matchedSerialLine) {
      this.virtualTimeUs += advanceUs;
    }
    this.finishEdgeRun();
    this.finishAdcRun();
    this.finishSerialRun();
    return this.toCircuitSnapshot(snapshot);
  }

  scheduleButtonPulse(pin: string, durationMs: number): FirmwareCircuitRuntimeSnapshot {
    if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 5_000) {
      throw new RangeError("Button pulse duration must be between 1 and 5000 milliseconds");
    }
    this.firmware.scheduleButtonPulse(pin, FIRMWARE_BUTTON_PULSE_LEAD_US, durationMs * 1_000);
    return this.snapshot();
  }

  queueSerialText(text: string): FirmwareCircuitRuntimeSnapshot {
    this.firmware.queueSerialText(text);
    return this.snapshot();
  }

  scheduleAnalogStep(pin: string, value: number, delayMs: number): FirmwareCircuitRuntimeSnapshot {
    this.requireDirectAnalogInput(pin);
    this.firmware.scheduleAnalogStep(pin, value, delayMs);
    return this.snapshot();
  }

  scheduleDigitalInput(
    atUs: number,
    pin: string,
    value: boolean,
  ): FirmwareCircuitRuntimeSnapshot {
    if (atUs <= this.virtualTimeUs) {
      this.firmware.setDigitalInput(pin, value);
      this.finishEdgeRun();
    } else {
      this.firmware.scheduleDigitalInput(atUs, pin, value);
    }
    return this.snapshot();
  }

  scheduleAnalogInput(
    atUs: number,
    pin: string,
    value: number,
  ): FirmwareCircuitRuntimeSnapshot {
    this.requireDirectAnalogInput(pin);
    if (atUs <= this.virtualTimeUs) {
      this.firmware.setAnalogInput(pin, value);
    } else {
      this.firmware.scheduleAnalogInput(atUs, pin, value);
    }
    return this.snapshot();
  }

  private requireDirectAnalogInput(pin: string): void {
    const channel = Number(pin.trim().toUpperCase().replace(/^A/u, ""));
    const analog = unoAnalogPin(pin) ?? (Number.isInteger(channel) && channel >= 0 && channel <= 5 ? `A${channel}` : undefined);
    if (analog && this.dividerInputs.has(analog)) {
      throw new RangeError(`${analog} is driven by the wired voltage divider.`);
    }
    if (analog && this.analogSupplyInputs.has(analog)) {
      throw new RangeError(`${analog} is connected to a regulated supply rail.`);
    }
  }

  setUltrasonicDistance(
    componentId: string,
    distanceCm: number,
  ): FirmwareCircuitRuntimeSnapshot {
    const tracker = this.hcSr04Trackers.find(
      (candidate) => candidate.componentId === componentId,
    );
    if (!tracker) {
      throw new RangeError(`Unknown HC-SR04 component: ${componentId}`);
    }
    if (tracker.peripheral) {
      tracker.peripheral.setDistanceCm(distanceCm);
    } else if (!Number.isFinite(distanceCm) || distanceCm < 2 || distanceCm > 400) {
      throw new RangeError("HC-SR04 distance must be between 2 and 400 cm");
    }
    tracker.distanceCm = distanceCm;
    return this.snapshot();
  }

  setUltrasonicEcho(componentId: string, enabled: boolean): FirmwareCircuitRuntimeSnapshot {
    const tracker = this.hcSr04Trackers.find((candidate) => candidate.componentId === componentId);
    if (!tracker) throw new RangeError(`Unknown HC-SR04 component: ${componentId}`);
    if (typeof enabled !== "boolean") throw new RangeError("HC-SR04 echo setting must be boolean");
    tracker.echoEnabled = enabled;
    tracker.peripheral?.setEchoEnabled(enabled);
    return this.snapshot();
  }

  setUltrasonicSkipNextEcho(componentId: string, queued: boolean): FirmwareCircuitRuntimeSnapshot {
    const tracker = this.hcSr04Trackers.find((candidate) => candidate.componentId === componentId);
    if (!tracker) throw new RangeError(`Unknown HC-SR04 component: ${componentId}`);
    if (typeof queued !== "boolean") throw new RangeError("Skip next echo setting must be boolean");
    tracker.peripheral?.setNextEchoSkipped(queued);
    return this.snapshot();
  }

  setDhtChecksumFault(componentId: string, queued: boolean): FirmwareCircuitRuntimeSnapshot {
    const tracker = this.dhtTrackers.find((candidate) => candidate.componentId === componentId);
    if (!tracker) throw new RangeError(`Unknown DHT component: ${componentId}`);
    if (typeof queued !== "boolean") throw new RangeError("DHT checksum fault setting must be boolean");
    tracker.peripheral.setNextChecksumCorrupted(queued);
    return this.snapshot();
  }

  setDhtReading(
    componentId: string,
    reading: { humidity?: number; temperatureC?: number },
  ): FirmwareCircuitRuntimeSnapshot {
    const tracker = this.dhtTrackers.find(
      (candidate) => candidate.componentId === componentId,
    );
    if (!tracker) throw new RangeError(`Unknown DHT component: ${componentId}`);
    if (reading.humidity === undefined && reading.temperatureC === undefined) {
      throw new RangeError("DHT reading must include humidity or temperature");
    }
    const humidity = reading.humidity ?? tracker.humidity;
    const temperatureC = reading.temperatureC ?? tracker.temperatureC;
    if (!Number.isFinite(humidity) || humidity < 0 || humidity > 100) {
      throw new RangeError("DHT humidity must be between 0 and 100 percent");
    }
    const temperatureMin = tracker.type === "DHT11" ? 0 : -40;
    const temperatureMax = tracker.type === "DHT11" ? 50 : 80;
    if (
      !Number.isFinite(temperatureC) ||
      temperatureC < temperatureMin ||
      temperatureC > temperatureMax
    ) {
      throw new RangeError(
        `DHT temperature must be between ${temperatureMin} and ${temperatureMax} °C`,
      );
    }
    tracker.peripheral.setReading(humidity, temperatureC);
    tracker.humidity = humidity;
    tracker.temperatureC = temperatureC;
    return this.snapshot();
  }

  snapshot(): FirmwareCircuitRuntimeSnapshot {
    return this.toCircuitSnapshot(this.firmware.snapshot());
  }

  getCapabilities(): FirmwareSimulationCapabilityReport {
    return {
      ...this.capabilities,
      supports: { ...this.capabilities.supports },
      fidelity: { ...this.capabilities.fidelity },
      limitations: [...this.capabilities.limitations],
    };
  }

  private finishEdgeRun(): void {
    if (this.edgeRun?.status !== "waiting") return;
    const match = this.firmware.matchedPinTransition;
    if (!match && this.virtualTimeUs < this.breakpointDeadlineUs) return;
    if (match) this.virtualTimeUs = Math.max(this.virtualTimeUs, match.microseconds);
    this.edgeRun = match
      ? { ...this.edgeRun, status: "matched", atUs: match.microseconds }
      : { ...this.edgeRun, status: "timeout" };
    this.firmware.clearPinTransition();
    this.running = false;
  }

  private finishAdcRun(): void {
    if (this.adcRun?.status !== "waiting") return;
    const match = this.firmware.matchedAdcReading;
    if (!match && this.virtualTimeUs < this.breakpointDeadlineUs) return;
    if (match) this.virtualTimeUs = match.completedAtUs;
    this.adcRun = match
      ? { ...this.adcRun, status: "matched", atUs: match.completedAtUs }
      : { ...this.adcRun, status: "timeout" };
    this.firmware.clearAdcReading();
    this.running = false;
  }

  private finishSerialRun(): void {
    if (this.serialRun?.status !== "waiting") return;
    const match = this.firmware.matchedSerialLine;
    if (!match && this.virtualTimeUs < this.breakpointDeadlineUs) return;
    if (match) this.virtualTimeUs = match.microseconds;
    this.serialRun = match
      ? { ...this.serialRun, status: "matched", atUs: match.microseconds, cycle: match.cycle }
      : { ...this.serialRun, status: "timeout" };
    this.firmware.clearSerialLine();
    this.running = false;
  }

  private toCircuitSnapshot(
    snapshot: UnoFirmwareSnapshot,
  ): FirmwareCircuitRuntimeSnapshot {
    for (const [pin, pending] of this.queuedDividerInputs) {
      if (!this.firmware.hasPendingAnalogVoltageStep(pin)) {
        this.dividerInputs.set(pin, pending.divider);
        this.queuedDividerInputs.delete(pin);
      }
    }
    const pinValues = mapPinValues(snapshot);
    const pinModes = mapPinModes(snapshot);
    observeNeoPixelPulses(this.neoPixelPulseTrackers, snapshot);
    const componentState = mapComponentState(
      this.project,
      this.bindings,
      pinValues,
      pinModes,
    );
    applyServoAngles(componentState, this.servoPulseTrackers);
    applyNeoPixelFrames(componentState, this.neoPixelPulseTrackers);
    applyDhtReadings(componentState, this.dhtTrackers);
    applyHcSr04Targets(componentState, this.hcSr04Trackers);
    applyLcdDisplays(componentState, this.lcdTrackers);
    const serialEvents = snapshot.serialLog.map((event, sequence) => ({
      sequence,
      cycle: event.cycle,
      atUs: event.microseconds,
      text: event.text,
    }));

    return {
      pinValues,
      componentState,
      serialLog: serialEvents.map(
        (event) => `[${formatMicroseconds(event.atUs)} us] ${event.text}`,
      ),
      running: this.running,
      stepIndex: 0,
      delayRemainingMs: 0,
      warnings: [],
      cycles: snapshot.cycles,
      virtualTimeUs: this.virtualTimeUs,
      pinModes,
      ...(this.analogSupplyNets.size ? {
        supplyVoltagesByNet: Object.fromEntries([...this.analogSupplyNets].flatMap(([id, { pin, voltage }]) =>
          pinModes[pin] === "output" ? [] : [[id, voltage]]
        ))
      } : {}),
      ...(snapshot.adcReadings ? { adcReadings: snapshot.adcReadings, adcChanges: snapshot.adcChanges } : {}),
      ...(this.dividerInputs.size ? {
        voltageDividers: [...this.dividerInputs.values()].map(divider => {
          const queued = this.queuedDividerInputs.get(divider.pin);
          return {
            ...divider,
            junctionVolts: dividerJunctionVoltage(divider),
            ...(queued ? { queued: { upperOhms: queued.divider.upperOhms, lowerOhms: queued.divider.lowerOhms, atUs: queued.atUs } } : {}),
          };
        }),
      } : {}),
      serialEvents,
      pinTransitions: (snapshot.pinTiming?.transitions ?? snapshot.transitions).map((event, index) => ({
        sequence: snapshot.pinTiming?.transitions[index]?.sequence ?? index,
        pin: event.pin,
        cycle: event.cycle,
        atUs: event.microseconds,
        value: event.value,
      })),
      truncatedPinHistories: snapshot.pinTiming?.truncatedPins,
      edgeRun: this.edgeRun,
      adcRun: this.adcRun,
      serialRun: this.serialRun,
      buttonPulses: snapshot.buttonPulses,
      analogSteps: snapshot.analogSteps,
      ultrasonicMeasurements: Object.fromEntries(this.hcSr04Trackers.flatMap((tracker) => {
        const measurement = tracker.peripheral?.getMeasurement();
        return measurement ? [[tracker.componentId, measurement] as const] : [];
      })),
      ultrasonicEchoSkips: this.hcSr04Trackers.filter((tracker) => tracker.peripheral?.nextEchoSkipped)
        .map((tracker) => tracker.componentId),
      dhtResponseFrames: Object.fromEntries(this.dhtTrackers.flatMap((tracker) => {
        const frame = tracker.peripheral.getResponseFrame();
        return frame ? [[tracker.componentId, frame] as const] : [];
      })),
      dhtChecksumFaults: this.dhtTrackers.filter((tracker) => tracker.peripheral.nextChecksumCorrupted)
        .map((tracker) => tracker.componentId),
      ...(snapshot.twiEvents?.length ? {
        i2cCapture: { events: snapshot.twiEvents, droppedEvents: snapshot.droppedTwiEvents ?? 0 },
      } : {}),
      lcdAddresses: Object.fromEntries(this.lcdTrackers.flatMap((tracker) => tracker.peripheral
        ? [[tracker.componentId, { configured: tracker.configuredAddress, device: tracker.peripheral.address }] as const]
        : [])),
      servoCommandHistory: Object.fromEntries(this.servoPulseTrackers.flatMap((tracker) => tracker.changes.length
        ? [[tracker.componentId, { changes: tracker.changes.slice(), truncated: tracker.truncated }] as const]
        : [])),
      partialSerialLine: snapshot.partialSerialLine,
      serialReceiver: snapshot.serialReceiver,
      droppedEvents: snapshot.droppedEvents,
      capabilities: this.getCapabilities(),
    };
  }
}

function collectProjectPeripherals(
  project: ProjectDocument,
  bindings: ComponentBinding[],
): ProjectPeripherals {
  const peripherals: FirmwarePeripheral[] = [];
  const dhtTrackers: DhtPeripheralTracker[] = [];
  const hcSr04Trackers: HcSr04PeripheralTracker[] = [];
  const lcdTrackers: LcdPeripheralTracker[] = [];

  for (const component of project.components) {
    const componentType = component.componentId.trim().toLowerCase();
    if (componentType === "ultrasonic-hcsr04") {
      const configuredDistance = boundedComponentNumber(
        component,
        ["targetDistanceCm", "distanceCm"],
        HC_SR04_DEFAULT_DISTANCE_CM,
        2,
        400,
      );
      const tracker: HcSr04PeripheralTracker = {
        componentId: component.id,
        initialDistanceCm: configuredDistance,
        distanceCm: configuredDistance,
        echoEnabled: true,
      };
      const triggerPin = explicitlyWiredSignalPin(
        project,
        component,
        "trigger",
      );
      const echoPin = explicitlyWiredSignalPin(project, component, "echo");
      const wiringReady = project.nets
        ? !ultrasonicWiringIssue(project, component)
        : explicitlyWiredSupplyPin(project, component.id, "power") === "5V" &&
          explicitlyWiredSupplyPin(project, component.id, "ground") === "GND";
      if (triggerPin && echoPin && triggerPin !== echoPin && wiringReady) {
        const peripheral = new HcSr04Peripheral({
          triggerPin,
          echoPin,
          distanceCm: configuredDistance,
        });
        tracker.peripheral = peripheral;
        peripherals.push(peripheral);
      }
      hcSr04Trackers.push(tracker);
      continue;
    }

    if (componentType === "dht11" || componentType === "dht22") {
      if (dhtWiringIssue(project, component)) continue;
      const signal = bindingForComponentPin(bindings, component.id, "signal");
      if (!signal) continue;
      const type = dhtType(component, componentType);
      const humidity = boundedComponentNumber(component, ["humidity"], 45, 0, 100);
      const temperatureC = boundedComponentNumber(
        component,
        ["temperatureC", "tempC", "temperature"],
        22,
        type === "DHT11" ? 0 : -40,
        type === "DHT11" ? 50 : 80,
      );
      const peripheral = new DhtSensorPeripheral({
        pin: signal.boardPin,
        type,
        humidity,
        temperatureC,
      });
      peripherals.push(peripheral);
      dhtTrackers.push({
        componentId: component.id,
        type,
        initialHumidity: humidity,
        initialTemperatureC: temperatureC,
        humidity,
        temperatureC,
        peripheral,
      });
      continue;
    }

    if (componentType !== "lcd-1602-i2c") continue;
    const configuredAddress = boundedI2cAddress(component.pins.address, 0x27);
    const tracker: LcdPeripheralTracker = { componentId: component.id, configuredAddress };
    lcdTrackers.push(tracker);
    if (lcdWiringIssue(project, component.id)) continue;
    const sda = bindingForComponentPin(bindings, component.id, "sda")?.boardPin;
    const scl = bindingForComponentPin(bindings, component.id, "scl")?.boardPin;
    if (!project.nets && (sda !== "A4" || scl !== "A5")) continue;
    const peripheral = new Pcf8574Lcd1602Peripheral({
      address: configuredAddress,
      columns: boundedInteger(component.pins.columns, 16, 1, 40),
      rows: boundedInteger(component.pins.rows, 2, 1, 4),
    });
    peripherals.push(peripheral);
    tracker.peripheral = peripheral;
  }

  return { peripherals, dhtTrackers, hcSr04Trackers, lcdTrackers };
}

function explicitlyWiredSignalPin(
  project: ProjectDocument,
  component: ComponentInstance,
  componentPin: string,
): string | undefined {
  const wired = explicitProjectBoardPin(project, component.id, componentPin);
  const configured = normalizeBoardPin(String(component.pins[componentPin] ?? ""));
  const normalizedWired = wired ? normalizeBoardPin(wired) : undefined;
  return normalizedWired && normalizedWired === configured
    ? normalizedWired
    : undefined;
}

function explicitlyWiredSupplyPin(
  project: ProjectDocument,
  componentId: string,
  componentPin: string,
): string | undefined {
  const wired = explicitProjectBoardPin(project, componentId, componentPin);
  if (!wired) return undefined;
  const normalized = wired.trim().toUpperCase();
  if (normalized === "5V" || normalized === "VCC") return "5V";
  if (normalized === "GND") return "GND";
  return undefined;
}

function explicitProjectBoardPin(
  project: ProjectDocument,
  componentId: string,
  componentPin: string,
): string | undefined {
  if (project.nets && project.nets.length > 0) {
    for (const net of project.nets) {
      const componentEndpoint = net.endpoints.find(
        (endpoint) =>
          endpoint.kind === "component-pin" &&
          endpoint.componentId === componentId &&
          endpoint.pin.trim().toLowerCase() === componentPin.toLowerCase(),
      );
      if (!componentEndpoint) continue;
      const boardEndpoint = net.endpoints.find(
        (endpoint) =>
          endpoint.kind === "board-pin" && endpoint.boardId === project.boardId,
      );
      if (boardEndpoint?.kind === "board-pin") return boardEndpoint.pin;
    }
    return undefined;
  }

  const connections = project.connections?.length
    ? project.connections
    : (project.pinAssignments ?? []);
  return connections.find(
    (connection) =>
      connection.componentId === componentId &&
      connection.pin.trim().toLowerCase() === componentPin.toLowerCase(),
  )?.boardPin;
}

function bindingForComponentPin(
  bindings: ComponentBinding[],
  componentId: string,
  componentPin: string,
): ComponentBinding | undefined {
  return bindings.find(
    (binding) =>
      binding.componentId === componentId &&
      binding.componentPin.trim().toLowerCase() === componentPin,
  );
}

function dhtType(
  component: ComponentInstance,
  componentType: string,
): DhtSensorType {
  const configured = String(component.pins.type ?? "").trim().toUpperCase();
  if (configured === "DHT11" || configured === "DHT22") return configured;
  return componentType === "dht11" ? "DHT11" : "DHT22";
}

function boundedComponentNumber(
  component: ComponentInstance,
  keys: string[],
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const sources = [component.values, component.configuration];
  for (const source of sources) {
    if (!source) continue;
    const entries = new Map(
      Object.entries(source).map(([key, value]) => [key.toLowerCase(), value]),
    );
    for (const key of keys) {
      const value = Number(entries.get(key.toLowerCase()));
      if (Number.isFinite(value)) return Math.max(minimum, Math.min(maximum, value));
    }
  }
  return fallback;
}

function boundedI2cAddress(value: PinValue | undefined, fallback: number): number {
  const parsed =
    typeof value === "number"
      ? value
      : /^0x[0-9a-f]+$/iu.test(String(value ?? "").trim())
        ? Number.parseInt(String(value).trim().slice(2), 16)
        : Number(value);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 0x7f ? parsed : fallback;
}

function boundedInteger(
  value: PinValue | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? Math.max(minimum, Math.min(maximum, Math.round(parsed)))
    : fallback;
}

function applyDhtReadings(
  componentState: Record<string, Record<string, PinValue>>,
  trackers: DhtPeripheralTracker[],
): void {
  for (const tracker of trackers) {
    const state = componentState[tracker.componentId] ?? {};
    state.humidity = tracker.humidity;
    state.temperatureC = tracker.temperatureC;
    componentState[tracker.componentId] = state;
  }
}

function resetDhtTrackers(trackers: DhtPeripheralTracker[]): void {
  for (const tracker of trackers) {
    tracker.peripheral.setReading(
      tracker.initialHumidity,
      tracker.initialTemperatureC,
    );
    tracker.humidity = tracker.initialHumidity;
    tracker.temperatureC = tracker.initialTemperatureC;
  }
}

function applyHcSr04Targets(
  componentState: Record<string, Record<string, PinValue>>,
  trackers: HcSr04PeripheralTracker[],
): void {
  for (const tracker of trackers) {
    const state = componentState[tracker.componentId] ?? {};
    for (const key of Object.keys(state)) {
      if (key.toLowerCase() === "targetdistancecm") delete state[key];
    }
    state.targetDistanceCm = tracker.distanceCm;
    state.echoEnabled = tracker.echoEnabled;
    componentState[tracker.componentId] = state;
  }
}

function resetHcSr04Trackers(trackers: HcSr04PeripheralTracker[]): void {
  for (const tracker of trackers) {
    tracker.distanceCm = tracker.initialDistanceCm;
    tracker.peripheral?.setDistanceCm(tracker.initialDistanceCm);
    tracker.echoEnabled = true;
    tracker.peripheral?.setEchoEnabled(true);
  }
}

function applyLcdDisplays(
  componentState: Record<string, Record<string, PinValue>>,
  trackers: LcdPeripheralTracker[],
): void {
  for (const tracker of trackers) {
    const state = componentState[tracker.componentId] ?? {};
    for (const key of Object.keys(state)) {
      const normalized = key.toLowerCase();
      if (normalized === "lasttext" || normalized === "backlight") delete state[key];
    }
    const display = tracker.peripheral?.snapshot();
    if (display?.displayChanged) state.lastText = display.text;
    if (display?.initialized) state.backlight = display.backlight;
    componentState[tracker.componentId] = state;
  }
}

function collectServoPulseTrackers(
  project: ProjectDocument,
  bindings: ComponentBinding[],
): ServoPulseTracker[] {
  const signalBindings = new Map<string, ComponentBinding>();
  for (const binding of bindings) {
    if (
      binding.componentPin.trim().toLowerCase() !== "signal" ||
      signalBindings.has(binding.componentId)
    )
      continue;
    signalBindings.set(binding.componentId, binding);
  }

  return project.components
    .filter(
      (component) => component.componentId.trim().toLowerCase() === "servo",
    )
    .map((component) => {
      const boardPin = servoSupplyIssue(project, component.id) || servoSignalIssue(project, component)
        ? undefined
        : signalBindings.get(component.id)?.boardPin;
      return {
        componentId: component.id,
        transitionPin: boardPin
          ? transitionPinForBoardPin(boardPin)
          : undefined,
        risingAtUs: undefined,
        angle: undefined,
        changes: [],
        truncated: false,
      };
    });
}

function transitionPinForBoardPin(boardPin: string): string {
  const digital = /^D(1[4-9])$/u.exec(boardPin);
  return digital ? `A${Number(digital[1]) - 14}` : boardPin;
}

function resetServoPulseTrackers(trackers: ServoPulseTracker[]): void {
  for (const tracker of trackers) {
    tracker.risingAtUs = undefined;
    tracker.angle = undefined;
    tracker.pulseWidthUs = undefined;
    tracker.changes.length = 0;
    tracker.truncated = false;
  }
}

function observeServoGpio(
  trackers: ServoPulseTracker[],
  event: FirmwareGpioEvent,
): void {
  for (const tracker of trackers) {
    if (event.pin !== tracker.transitionPin) continue;
    if (event.current.mode !== "output") {
      tracker.risingAtUs = undefined;
      continue;
    }
    if (event.current.value === event.previous.value) continue;
    if (event.current.value) {
      tracker.risingAtUs = event.microseconds;
      continue;
    }
    const risingAtUs = tracker.risingAtUs;
    tracker.risingAtUs = undefined;
    if (risingAtUs === undefined) continue;
    const width = event.microseconds - risingAtUs;
    const angle = servoAngleFromPulseWidth(width);
    if (angle === undefined) continue;
    if (tracker.angle !== angle) {
      if (tracker.changes.length === MAX_RETAINED_SERVO_COMMANDS) {
        tracker.changes.shift();
        tracker.truncated = true;
      }
      tracker.changes.push({ pin: event.pin, cycle: event.cycle, atUs: event.microseconds, angle, pulseWidthUs: width });
    }
    tracker.angle = angle;
    tracker.pulseWidthUs = width;
  }
}

/**
 * Arduino Servo's default attach calibration emits roughly 544–2400 us pulses
 * for 0–180 degrees. Small instruction-boundary jitter is accepted and then
 * clamped; incomplete or out-of-band pulses do not invent a mechanical angle.
 * This reconstructs the command angle only, not servo load, speed, or position.
 */
function servoAngleFromPulseWidth(pulseWidthUs: number): number | undefined {
  if (
    !Number.isFinite(pulseWidthUs) ||
    pulseWidthUs <
      ARDUINO_SERVO_MIN_PULSE_US - SERVO_PULSE_JITTER_TOLERANCE_US ||
    pulseWidthUs > ARDUINO_SERVO_MAX_PULSE_US + SERVO_PULSE_JITTER_TOLERANCE_US
  ) {
    return undefined;
  }
  const boundedPulse = Math.max(
    ARDUINO_SERVO_MIN_PULSE_US,
    Math.min(ARDUINO_SERVO_MAX_PULSE_US, pulseWidthUs),
  );
  return Math.round(
    ((boundedPulse - ARDUINO_SERVO_MIN_PULSE_US) * 180) /
      (ARDUINO_SERVO_MAX_PULSE_US - ARDUINO_SERVO_MIN_PULSE_US),
  );
}

function applyServoAngles(
  componentState: Record<string, Record<string, PinValue>>,
  trackers: ServoPulseTracker[],
): void {
  for (const tracker of trackers) {
    const state = componentState[tracker.componentId] ?? {};
    for (const key of Object.keys(state)) {
      const normalized = key.toLowerCase();
      if (normalized === "angle" || normalized === "pulsewidthus") delete state[key];
    }
    if (tracker.angle !== undefined) state.angle = tracker.angle;
    if (tracker.pulseWidthUs !== undefined) state.pulseWidthUs = tracker.pulseWidthUs;
    componentState[tracker.componentId] = state;
  }
}

function collectNeoPixelPulseTrackers(
  project: ProjectDocument,
  bindings: ComponentBinding[],
): NeoPixelPulseTracker[] {
  const signalBindings = new Map<string, ComponentBinding>();
  const signalPinNames = new Set(["signal", "data", "din", "pixel", "pin"]);
  for (const binding of bindings) {
    if (
      !signalPinNames.has(binding.componentPin.trim().toLowerCase()) ||
      signalBindings.has(binding.componentId)
    ) {
      continue;
    }
    signalBindings.set(binding.componentId, binding);
  }

  return project.components
    .filter(
      (component) =>
        component.componentId.trim().toLowerCase() === "neopixel-strip",
    )
    .map((component) => {
      const boardPin = neoPixelWiringIssue(project, component)
        ? undefined
        : signalBindings.get(component.id)?.boardPin;
      const pixelCount = boundedNeoPixelCount(component.pins.count);
      return {
        componentId: component.id,
        boardPin,
        transitionPin: boardPin
          ? transitionPinForBoardPin(boardPin)
          : undefined,
        pixelCount,
        expectedBitCount: pixelCount * NEOPIXEL_BITS_PER_PIXEL,
        frameBits: [],
        completedFrame: undefined,
        acceptingFrame: false,
        invalidUntilReset: false,
        risingCycle: undefined,
        pendingBit: undefined,
        pendingRiseCycle: undefined,
        lowSinceCycle: 0,
        lastTransitionCycle: undefined,
      };
    });
}

function boundedNeoPixelCount(value: PinValue | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return NEOPIXEL_DEFAULT_PIXELS;
  return Math.max(1, Math.min(NEOPIXEL_MAX_PIXELS, Math.round(parsed)));
}

function resetNeoPixelPulseTrackers(trackers: NeoPixelPulseTracker[]): void {
  for (const tracker of trackers) {
    tracker.frameBits = [];
    tracker.completedFrame = undefined;
    tracker.acceptingFrame = false;
    tracker.invalidUntilReset = false;
    tracker.risingCycle = undefined;
    tracker.pendingBit = undefined;
    tracker.pendingRiseCycle = undefined;
    tracker.lowSinceCycle = 0;
    tracker.lastTransitionCycle = undefined;
  }
}

function observeNeoPixelPulses(
  trackers: NeoPixelPulseTracker[],
  snapshot: UnoFirmwareSnapshot,
): void {
  for (const tracker of trackers) {
    if (!tracker.transitionPin) continue;

    for (const transition of snapshot.transitions) {
      if (transition.pin !== tracker.transitionPin) continue;
      if (
        tracker.lastTransitionCycle !== undefined &&
        transition.cycle <= tracker.lastTransitionCycle
      )
        continue;
      tracker.lastTransitionCycle = transition.cycle;
      observeNeoPixelTransition(tracker, transition.cycle, transition.value);
    }

    if (
      tracker.risingCycle === undefined &&
      snapshot.cycles >= tracker.lowSinceCycle &&
      snapshot.cycles - tracker.lowSinceCycle >= NEOPIXEL_RESET_CYCLES
    ) {
      finishNeoPixelResetInterval(tracker);
    }
  }
}

function observeNeoPixelTransition(
  tracker: NeoPixelPulseTracker,
  cycle: number,
  value: boolean,
): void {
  if (value) {
    const lowCycles = cycle - tracker.lowSinceCycle;
    if (
      tracker.risingCycle === undefined &&
      lowCycles >= NEOPIXEL_RESET_CYCLES
    ) {
      finishNeoPixelResetInterval(tracker);
    }

    if (tracker.risingCycle !== undefined) {
      invalidateNeoPixelPartialFrame(tracker);
    } else if (
      tracker.pendingBit !== undefined &&
      tracker.pendingRiseCycle !== undefined
    ) {
      const bitPeriod = cycle - tracker.pendingRiseCycle;
      if (!isNearNeoPixelTiming(bitPeriod, NEOPIXEL_BIT_PERIOD_CYCLES)) {
        invalidateNeoPixelPartialFrame(tracker);
      } else {
        appendNeoPixelBit(tracker, tracker.pendingBit);
      }
    }

    tracker.pendingBit = undefined;
    tracker.pendingRiseCycle = undefined;
    tracker.risingCycle = cycle;
    return;
  }

  const risingCycle = tracker.risingCycle;
  tracker.risingCycle = undefined;
  tracker.lowSinceCycle = cycle;
  if (
    risingCycle === undefined ||
    !tracker.acceptingFrame ||
    tracker.invalidUntilReset
  ) {
    tracker.pendingBit = undefined;
    tracker.pendingRiseCycle = undefined;
    if (risingCycle === undefined && tracker.frameBits.length > 0)
      invalidateNeoPixelPartialFrame(tracker);
    return;
  }

  const bit = neoPixelBitFromHighCycles(cycle - risingCycle);
  if (bit === undefined) {
    invalidateNeoPixelPartialFrame(tracker);
    return;
  }
  tracker.pendingBit = bit;
  tracker.pendingRiseCycle = risingCycle;
}

function finishNeoPixelResetInterval(tracker: NeoPixelPulseTracker): void {
  if (
    !tracker.invalidUntilReset &&
    tracker.acceptingFrame &&
    tracker.pendingBit !== undefined
  ) {
    appendNeoPixelBit(tracker, tracker.pendingBit);
  }

  if (
    !tracker.invalidUntilReset &&
    tracker.acceptingFrame &&
    tracker.frameBits.length === tracker.expectedBitCount
  ) {
    tracker.completedFrame = decodeNeoPixelGrbFrame(
      tracker.frameBits,
      tracker.pixelCount,
    );
  }

  tracker.frameBits = [];
  tracker.acceptingFrame = true;
  tracker.invalidUntilReset = false;
  tracker.risingCycle = undefined;
  tracker.pendingBit = undefined;
  tracker.pendingRiseCycle = undefined;
}

function appendNeoPixelBit(tracker: NeoPixelPulseTracker, bit: 0 | 1): void {
  if (
    !tracker.acceptingFrame ||
    tracker.invalidUntilReset ||
    tracker.frameBits.length >= tracker.expectedBitCount
  ) {
    invalidateNeoPixelPartialFrame(tracker);
    return;
  }
  tracker.frameBits.push(bit);
}

function invalidateNeoPixelPartialFrame(tracker: NeoPixelPulseTracker): void {
  tracker.frameBits = [];
  tracker.acceptingFrame = false;
  tracker.invalidUntilReset = true;
  tracker.pendingBit = undefined;
  tracker.pendingRiseCycle = undefined;
}

function neoPixelBitFromHighCycles(highCycles: number): 0 | 1 | undefined {
  if (isNearNeoPixelTiming(highCycles, NEOPIXEL_ZERO_HIGH_CYCLES)) return 0;
  if (isNearNeoPixelTiming(highCycles, NEOPIXEL_ONE_HIGH_CYCLES)) return 1;
  return undefined;
}

function isNearNeoPixelTiming(
  actualCycles: number,
  expectedCycles: number,
): boolean {
  return (
    Number.isFinite(actualCycles) &&
    Math.abs(actualCycles - expectedCycles) <=
      NEOPIXEL_INSTRUCTION_JITTER_CYCLES
  );
}

function decodeNeoPixelGrbFrame(
  bits: number[],
  pixelCount: number,
): NeoPixelColor[] {
  const colors: NeoPixelColor[] = [];
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * NEOPIXEL_BITS_PER_PIXEL;
    colors.push({
      green: byteFromBits(bits, offset),
      red: byteFromBits(bits, offset + 8),
      blue: byteFromBits(bits, offset + 16),
    });
  }
  return colors;
}

function byteFromBits(bits: number[], offset: number): number {
  let value = 0;
  for (let bit = 0; bit < 8; bit += 1)
    value = (value << 1) | (bits[offset + bit] ?? 0);
  return value;
}

function applyNeoPixelFrames(
  componentState: Record<string, Record<string, PinValue>>,
  trackers: NeoPixelPulseTracker[],
): void {
  for (const tracker of trackers) {
    const state = componentState[tracker.componentId] ?? {};
    for (const key of Object.keys(state)) {
      const normalized = key.toLowerCase();
      if (normalized === "neopixel" || normalized === "neopixelpixels")
        delete state[key];
    }

    const frame = tracker.completedFrame;
    const firstPixel = frame?.[0];
    if (frame && firstPixel) {
      state.neopixel = `rgb(${firstPixel.red}, ${firstPixel.green}, ${firstPixel.blue})`;
      // Compact, deterministic, and bounded to NEOPIXEL_MAX_PIXELS entries.
      state.neopixelPixels = frame.map(formatNeoPixelHex).join(",");
    }
    componentState[tracker.componentId] = state;
  }
}

function formatNeoPixelHex(color: NeoPixelColor): string {
  return `#${hexChannel(color.red)}${hexChannel(color.green)}${hexChannel(color.blue)}`;
}

function hexChannel(value: number): string {
  return value.toString(16).padStart(2, "0").toUpperCase();
}

function assertSupportedSession(
  config: PreparedFirmwareSimulationSessionConfig,
): void {
  if (config.project.boardId !== "arduino-uno") {
    throw new Error(
      "Compiled firmware simulation currently supports Arduino Uno projects only.",
    );
  }
  if (config.artifact.manifest.fqbn !== "arduino:avr:uno") {
    throw new Error(
      "Compiled firmware simulation requires an arduino:avr:uno artifact.",
    );
  }
  if (config.artifact.manifest.sourceHash !== config.expectedSourceHash) {
    throw new Error(
      "The firmware artifact is stale for the current generated sketch.",
    );
  }
}

function validateAdvance(durationUs: number): void {
  if (
    !Number.isFinite(durationUs) ||
    durationUs < 0 ||
    durationUs > MAX_FIRMWARE_SIMULATION_ADVANCE_US
  ) {
    throw new RangeError(
      `durationUs must be between 0 and ${MAX_FIRMWARE_SIMULATION_ADVANCE_US}`,
    );
  }
}

function mapPinValues(snapshot: UnoFirmwareSnapshot): Record<string, PinValue> {
  const values: Record<string, PinValue> = {};
  for (let pin = 0; pin <= 19; pin += 1) {
    const rawPin = pin <= 13 ? `D${pin}` : `A${pin - 14}`;
    values[`D${pin}`] = logicValue(snapshot, rawPin);
  }
  for (let pin = 0; pin <= 5; pin += 1) {
    const analogPin = `A${pin}`;
    const digitalState =
      snapshot.digitalPins[analogPin as keyof typeof snapshot.digitalPins];
    values[analogPin] =
      digitalState?.mode === "output"
        ? logicValue(snapshot, analogPin)
        : (snapshot.analogInputs[
            analogPin as keyof typeof snapshot.analogInputs
          ] ?? logicValue(snapshot, analogPin));
  }
  return values;
}

function mapPinModes(
  snapshot: UnoFirmwareSnapshot,
): Record<string, FirmwarePinMode> {
  const modes: Record<string, FirmwarePinMode> = {};
  for (let pin = 0; pin <= 19; pin += 1) {
    const rawPin = pin <= 13 ? `D${pin}` : `A${pin - 14}`;
    modes[`D${pin}`] =
      snapshot.digitalPins[rawPin as keyof typeof snapshot.digitalPins]?.mode ??
      "input";
  }
  for (let pin = 0; pin <= 5; pin += 1) {
    const analogPin = `A${pin}`;
    modes[analogPin] =
      snapshot.digitalPins[analogPin as keyof typeof snapshot.digitalPins]
        ?.mode ?? "input";
  }
  return modes;
}

function logicValue(
  snapshot: UnoFirmwareSnapshot,
  pin: string,
): "HIGH" | "LOW" {
  return snapshot.digitalPins[pin as keyof typeof snapshot.digitalPins]?.value
    ? "HIGH"
    : "LOW";
}

function mapComponentState(
  project: ProjectDocument,
  bindings: ComponentBinding[],
  pinValues: Record<string, PinValue>,
  pinModes: Record<string, FirmwarePinMode>,
): Record<string, Record<string, PinValue>> {
  const result = Object.fromEntries(
    project.components.map((component) => [
      component.id,
      { ...(project.simulationState?.componentState?.[component.id] ?? {}) },
    ]),
  ) as Record<string, Record<string, PinValue>>;
  const selectedValue = new Set<string>();

  for (const binding of bindings) {
    const state = result[binding.componentId] ?? {};
    const value = pinValues[binding.boardPin] ?? "LOW";
    state[binding.componentPin] = value;
    if (
      pinModes[binding.boardPin] === "output" ||
      !selectedValue.has(binding.componentId)
    ) {
      state.value = value;
      selectedValue.add(binding.componentId);
    }
    result[binding.componentId] = state;
  }

  return result;
}

function collectComponentBindings(
  project: ProjectDocument,
): ComponentBinding[] {
  const bindings = new Map<string, ComponentBinding>();
  const legacy = project.connections?.length
    ? project.connections
    : (project.pinAssignments ?? []);
  for (const connection of legacy) addLegacyBinding(bindings, connection);

  for (const net of project.nets ?? []) {
    const board = net.endpoints.find(
      (endpoint) =>
        endpoint.kind === "board-pin" && endpoint.boardId === project.boardId,
    );
    if (!board || board.kind !== "board-pin") continue;
    for (const endpoint of net.endpoints) {
      if (endpoint.kind !== "component-pin") continue;
      addBinding(bindings, endpoint.componentId, endpoint.pin, board.pin);
    }
  }

  for (const component of project.components)
    addComponentPinBindings(bindings, component);
  return Array.from(bindings.values()).sort((left, right) =>
    `${left.componentId}\u0000${left.componentPin}\u0000${left.boardPin}`.localeCompare(
      `${right.componentId}\u0000${right.componentPin}\u0000${right.boardPin}`,
    ),
  );
}

function addLegacyBinding(
  bindings: Map<string, ComponentBinding>,
  connection: CircuitConnection,
): void {
  addBinding(
    bindings,
    connection.componentId,
    connection.pin,
    connection.boardPin,
  );
}

function addComponentPinBindings(
  bindings: Map<string, ComponentBinding>,
  component: ComponentInstance,
): void {
  for (const [pinName, pinValue] of Object.entries(component.pins)) {
    if (typeof pinValue !== "string" && typeof pinValue !== "number") continue;
    addBinding(bindings, component.id, pinName, String(pinValue));
  }
}

function addBinding(
  bindings: Map<string, ComponentBinding>,
  componentId: string,
  componentPin: string,
  boardPin: string,
): void {
  const normalized = normalizeBoardPin(boardPin);
  if (!normalized || !componentId.trim() || !componentPin.trim()) return;
  const key = `${componentId}\u0000${componentPin}\u0000${normalized}`;
  bindings.set(key, { componentId, componentPin, boardPin: normalized });
}

function normalizeBoardPin(value: string): string | undefined {
  const normalized = value.trim().toUpperCase();
  const analog = /^A([0-5])$/u.exec(normalized);
  if (analog) return `A${analog[1]}`;
  const digital = /^(?:D)?(\d{1,2})$/u.exec(normalized);
  if (!digital) return undefined;
  const pin = Number(digital[1]);
  return Number.isInteger(pin) && pin >= 0 && pin <= 19 ? `D${pin}` : undefined;
}

function formatMicroseconds(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(3).replace(/0+$/u, "").replace(/\.$/u, "");
}
