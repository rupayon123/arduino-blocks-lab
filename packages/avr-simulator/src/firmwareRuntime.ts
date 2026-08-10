import {
  AVRADC,
  AVRTWI,
  AVRUSART,
  PinState,
  adcConfig,
  twiConfig,
  usart0Config,
  type TWIEventHandler,
} from "avr8js";
import {
  UNO_CLOCK_HZ,
  UnoAvrRunner,
  type UnoPin,
  type UnoPortName,
} from "./index";

export const MAX_FIRMWARE_ADVANCE_MICROSECONDS = 100_000;
const MAX_CAPTURED_EVENTS = 4_096;

export type UnoDigitalPin =
  | `D${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13}`
  | `A${0 | 1 | 2 | 3 | 4 | 5}`;

export type UnoAnalogPin = `A${0 | 1 | 2 | 3 | 4 | 5}`;

export type FirmwarePinMode = "input" | "input-pullup" | "output";

export interface FirmwareDigitalPinState {
  mode: FirmwarePinMode;
  value: boolean;
}

export interface FirmwarePinTransition {
  pin: UnoDigitalPin;
  cycle: number;
  microseconds: number;
  value: boolean;
}

export interface FirmwareSerialEvent {
  cycle: number;
  microseconds: number;
  text: string;
}

export interface FirmwareGpioEvent {
  pin: UnoDigitalPin;
  cycle: number;
  microseconds: number;
  previous: FirmwareDigitalPinState;
  current: FirmwareDigitalPinState;
}

interface FirmwareTwiEventBase {
  cycle: number;
  microseconds: number;
}

export type FirmwareTwiDirection = "read" | "write";

export type FirmwareTwiEvent =
  | (FirmwareTwiEventBase & { type: "start"; repeated: boolean })
  | (FirmwareTwiEventBase & {
      type: "address";
      address: number;
      direction: FirmwareTwiDirection;
      acknowledged: boolean;
    })
  | (FirmwareTwiEventBase & {
      type: "write";
      address?: number;
      value: number;
      acknowledged: boolean;
    })
  | (FirmwareTwiEventBase & {
      type: "read";
      address?: number;
      value: number;
      masterAcknowledged: boolean;
    })
  | (FirmwareTwiEventBase & { type: "stop"; address?: number });

export type FirmwareTwiAddressEvent = Extract<
  FirmwareTwiEvent,
  { type: "address" }
>;
export type FirmwareTwiWriteEvent = Extract<
  FirmwareTwiEvent,
  { type: "write" }
>;
export type FirmwareTwiReadEvent = Extract<FirmwareTwiEvent, { type: "read" }>;
export type FirmwareTwiStopEvent = Extract<FirmwareTwiEvent, { type: "stop" }>;

export interface FirmwareTwiSlave {
  address: number;
  onAddress?(
    event: Omit<FirmwareTwiAddressEvent, "acknowledged">,
  ): boolean | void;
  writeByte?(
    value: number,
    event: Omit<FirmwareTwiWriteEvent, "acknowledged">,
  ): boolean | void;
  readByte?(event: Omit<FirmwareTwiReadEvent, "value">): number;
  onStop?(event: FirmwareTwiStopEvent): void;
}

export interface FirmwarePeripheralHost {
  readonly clockHz: number;
  readonly cycles: number;
  readonly virtualTimeUs: number;
  getDigitalPinState(pin: string | number): FirmwareDigitalPinState;
  setDigitalInput(pin: string | number, value: boolean): void;
  scheduleDigitalInputAtCycle(
    cycle: number,
    pin: string | number,
    value: boolean,
  ): void;
  scheduleDigitalInputAfterMicroseconds(
    delayUs: number,
    pin: string | number,
    value: boolean,
  ): void;
  onGpioChange(listener: (event: FirmwareGpioEvent) => void): () => void;
  registerTwiSlave(slave: FirmwareTwiSlave): () => void;
}

export interface FirmwarePeripheral {
  connect(host: FirmwarePeripheralHost): void | (() => void);
  reset?(host: FirmwarePeripheralHost): void;
}

export interface UnoFirmwareRuntimeOptions {
  peripherals?: readonly FirmwarePeripheral[];
}

export interface UnoFirmwareSnapshot {
  cycles: number;
  virtualTimeUs: number;
  digitalPins: Partial<Record<UnoDigitalPin, FirmwareDigitalPinState>>;
  analogInputs: Partial<Record<UnoAnalogPin, number>>;
  serialLog: FirmwareSerialEvent[];
  transitions: FirmwarePinTransition[];
  twiEvents: FirmwareTwiEvent[];
  partialSerialLine: string;
  droppedEvents: number;
}

type ScheduledInput =
  | {
      sequence: number;
      cycle: number;
      kind: "digital";
      pin: UnoDigitalPin;
      value: boolean;
    }
  | {
      sequence: number;
      cycle: number;
      kind: "analog";
      pin: UnoAnalogPin;
      value: number;
    }
  | { sequence: number; cycle: number; kind: "serial"; value: number };

const boardPins: UnoDigitalPin[] = [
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
  "D13",
  "A0",
  "A1",
  "A2",
  "A3",
  "A4",
  "A5",
];

const analogPins: UnoAnalogPin[] = ["A0", "A1", "A2", "A3", "A4", "A5"];

export function unoPinForBoardPin(value: string | number): UnoPin {
  const normalized = String(value).trim().toUpperCase();
  const analog = /^A([0-5])$/u.exec(normalized);
  if (analog) return { port: "C", pin: Number(analog[1]) };

  const digital = /^(?:D)?(\d{1,2})$/u.exec(normalized);
  const pin = digital ? Number(digital[1]) : Number.NaN;
  if (pin >= 0 && pin <= 7) return { port: "D", pin };
  if (pin >= 8 && pin <= 13) return { port: "B", pin: pin - 8 };
  if (pin >= 14 && pin <= 19) return { port: "C", pin: pin - 14 };
  throw new RangeError(`Unsupported Arduino Uno pin: ${String(value)}`);
}

export function boardPinForUnoPin(
  port: UnoPortName,
  pin: number,
): UnoDigitalPin | undefined {
  if (!Number.isInteger(pin) || pin < 0 || pin > 7) return undefined;
  if (port === "D") return `D${pin}` as UnoDigitalPin;
  if (port === "B" && pin <= 5) return `D${pin + 8}` as UnoDigitalPin;
  if (port === "C" && pin <= 5) return `A${pin}` as UnoDigitalPin;
  return undefined;
}

export type DhtSensorType = "DHT11" | "DHT22";

export interface DhtSensorPeripheralOptions {
  pin: string | number;
  type: DhtSensorType;
  humidity: number;
  temperatureC: number;
}

const DHT_RESPONSE_DELAY_US = 20;
const DHT_RESPONSE_PULSE_US = 80;
const DHT_DATA_LOW_US = 50;
const DHT_ZERO_HIGH_US = 28;
const DHT_ONE_HIGH_US = 70;

/**
 * Cycle-timed DHT11/DHT22 peripheral for compiled firmware.
 *
 * It watches the firmware's real GPIO direction changes, recognizes the
 * sensor-specific start pulse, and drives the 40-bit response onto the input
 * pin. Readings are encoded on the wire; no sketch source or generated state
 * is inspected.
 */
export class DhtSensorPeripheral implements FirmwarePeripheral {
  readonly pin: UnoDigitalPin;
  readonly type: DhtSensorType;
  private humidity: number;
  private temperatureC: number;
  private host?: FirmwarePeripheralHost;
  private lowStartedCycle?: number;
  private lowEndedCycle?: number;
  private responseUntilCycle = 0;

  constructor(options: DhtSensorPeripheralOptions) {
    this.pin = normalizeDigitalPin(options.pin);
    this.type = options.type;
    this.validateReading(options.humidity, options.temperatureC);
    this.humidity = options.humidity;
    this.temperatureC = options.temperatureC;
  }

  setReading(humidity: number, temperatureC: number): void {
    this.validateReading(humidity, temperatureC);
    this.humidity = humidity;
    this.temperatureC = temperatureC;
  }

  connect(host: FirmwarePeripheralHost): () => void {
    if (this.host) throw new Error("DHT peripheral is already connected");
    this.host = host;
    host.setDigitalInput(this.pin, true);
    const removeListener = host.onGpioChange((event) =>
      this.handleGpioChange(event),
    );
    return () => {
      removeListener();
      if (this.host === host) this.host = undefined;
    };
  }

  reset(host: FirmwarePeripheralHost): void {
    this.lowStartedCycle = undefined;
    this.lowEndedCycle = undefined;
    this.responseUntilCycle = 0;
    host.setDigitalInput(this.pin, true);
  }

  private handleGpioChange(event: FirmwareGpioEvent): void {
    if (event.pin !== this.pin) return;

    if (event.current.mode === "output" && !event.current.value) {
      if (event.previous.mode !== "output" || event.previous.value) {
        this.lowStartedCycle = event.cycle;
        this.lowEndedCycle = undefined;
      }
      return;
    }

    if (
      event.current.mode === "output" &&
      event.current.value &&
      this.lowStartedCycle !== undefined
    ) {
      this.lowEndedCycle ??= event.cycle;
      return;
    }

    if (
      event.previous.mode !== "output" ||
      event.current.mode === "output" ||
      this.lowStartedCycle === undefined
    ) {
      return;
    }

    const lowCycles =
      (this.lowEndedCycle ?? event.cycle) - this.lowStartedCycle;
    this.lowStartedCycle = undefined;
    this.lowEndedCycle = undefined;
    const minimumStartUs = this.type === "DHT22" ? 1_000 : 18_000;
    if (
      lowCycles < microsecondsToCycles(minimumStartUs) ||
      event.cycle < this.responseUntilCycle
    )
      return;
    this.scheduleResponse(event.cycle);
  }

  private scheduleResponse(releaseCycle: number): void {
    const host = this.host;
    if (!host) return;

    let cycle = releaseCycle + microsecondsToCycles(DHT_RESPONSE_DELAY_US);
    host.scheduleDigitalInputAtCycle(cycle, this.pin, false);
    cycle += microsecondsToCycles(DHT_RESPONSE_PULSE_US);
    host.scheduleDigitalInputAtCycle(cycle, this.pin, true);
    cycle += microsecondsToCycles(DHT_RESPONSE_PULSE_US);
    host.scheduleDigitalInputAtCycle(cycle, this.pin, false);

    for (const byte of this.responseBytes()) {
      for (let bit = 7; bit >= 0; bit -= 1) {
        cycle += microsecondsToCycles(DHT_DATA_LOW_US);
        host.scheduleDigitalInputAtCycle(cycle, this.pin, true);
        cycle += microsecondsToCycles(
          byte & (1 << bit) ? DHT_ONE_HIGH_US : DHT_ZERO_HIGH_US,
        );
        host.scheduleDigitalInputAtCycle(cycle, this.pin, false);
      }
    }

    cycle += microsecondsToCycles(DHT_DATA_LOW_US);
    host.scheduleDigitalInputAtCycle(cycle, this.pin, true);
    this.responseUntilCycle = cycle;
  }

  private responseBytes(): readonly number[] {
    let data: number[];
    if (this.type === "DHT22") {
      const humidity = Math.round(this.humidity * 10);
      const temperature = Math.round(Math.abs(this.temperatureC) * 10);
      data = [
        humidity >> 8,
        humidity & 0xff,
        (temperature >> 8) | (this.temperatureC < 0 ? 0x80 : 0),
        temperature & 0xff,
      ];
    } else {
      const humidity = Math.round(this.humidity * 10);
      const temperature = Math.round(Math.abs(this.temperatureC) * 10);
      data = [
        Math.floor(humidity / 10),
        humidity % 10,
        Math.floor(temperature / 10),
        temperature % 10,
      ];
      if (this.temperatureC < 0) data[3] = (data[3] ?? 0) | 0x80;
    }
    return [...data, data.reduce((sum, value) => sum + value, 0) & 0xff];
  }

  private validateReading(humidity: number, temperatureC: number): void {
    if (!Number.isFinite(humidity) || humidity < 0 || humidity > 100) {
      throw new RangeError(
        "DHT humidity must be a finite percentage from 0 through 100",
      );
    }
    if (
      !Number.isFinite(temperatureC) ||
      Math.abs(temperatureC) > (this.type === "DHT22" ? 3_276.7 : 255.9)
    ) {
      throw new RangeError(
        `DHT temperature is outside the encodable ${this.type} range`,
      );
    }
  }
}

export const HC_SR04_MIN_DISTANCE_CM = 2;
export const HC_SR04_MAX_DISTANCE_CM = 400;
export const HC_SR04_DEFAULT_DISTANCE_CM = 42;
export const HC_SR04_ECHO_US_PER_CM = 58;

const HC_SR04_MIN_TRIGGER_US = 10;
const HC_SR04_RESPONSE_DELAY_US = 100;

export interface HcSr04PeripheralOptions {
  triggerPin: string | number;
  echoPin: string | number;
  distanceCm?: number;
}

/**
 * Cycle-timed HC-SR04 responder for compiled firmware.
 *
 * A response is produced only after the configured TRIG pin is driven HIGH by
 * firmware for at least 10 microseconds. ECHO remains HIGH for 58 microseconds
 * per configured centimeter, matching the conversion used by the starter
 * sketch. The target can be updated between measurements without inspecting
 * or replacing the compiled program.
 */
export class HcSr04Peripheral implements FirmwarePeripheral {
  readonly triggerPin: UnoDigitalPin;
  readonly echoPin: UnoDigitalPin;
  private distanceCm: number;
  private host?: FirmwarePeripheralHost;
  private triggerHighCycle?: number;
  private responseUntilCycle = 0;

  constructor(options: HcSr04PeripheralOptions) {
    this.triggerPin = normalizeDigitalPin(options.triggerPin);
    this.echoPin = normalizeDigitalPin(options.echoPin);
    if (this.triggerPin === this.echoPin) {
      throw new RangeError("HC-SR04 TRIG and ECHO must use different pins");
    }
    this.distanceCm = validateHcSr04DistanceCm(
      options.distanceCm ?? HC_SR04_DEFAULT_DISTANCE_CM,
    );
  }

  setDistanceCm(distanceCm: number): void {
    this.distanceCm = validateHcSr04DistanceCm(distanceCm);
  }

  connect(host: FirmwarePeripheralHost): () => void {
    if (this.host) throw new Error("HC-SR04 peripheral is already connected");
    this.host = host;
    host.setDigitalInput(this.echoPin, false);
    const removeListener = host.onGpioChange((event) =>
      this.handleGpioChange(event),
    );
    return () => {
      removeListener();
      if (this.host === host) this.host = undefined;
    };
  }

  reset(host: FirmwarePeripheralHost): void {
    this.triggerHighCycle = undefined;
    this.responseUntilCycle = 0;
    host.setDigitalInput(this.echoPin, false);
  }

  private handleGpioChange(event: FirmwareGpioEvent): void {
    if (event.pin !== this.triggerPin) return;

    if (event.current.mode === "output" && event.current.value) {
      if (event.previous.mode !== "output" || !event.previous.value) {
        this.triggerHighCycle = event.cycle;
      }
      return;
    }

    if (
      event.previous.mode === "output" &&
      event.previous.value &&
      event.current.mode === "output" &&
      !event.current.value &&
      this.triggerHighCycle !== undefined
    ) {
      const triggerCycles = event.cycle - this.triggerHighCycle;
      this.triggerHighCycle = undefined;
      if (
        triggerCycles < microsecondsToCycles(HC_SR04_MIN_TRIGGER_US) ||
        event.cycle < this.responseUntilCycle
      ) {
        return;
      }
      this.scheduleEcho(event.cycle);
      return;
    }

    if (event.current.mode !== "output") this.triggerHighCycle = undefined;
  }

  private scheduleEcho(triggerEndCycle: number): void {
    const host = this.host;
    if (!host) return;
    const highCycle =
      triggerEndCycle + microsecondsToCycles(HC_SR04_RESPONSE_DELAY_US);
    const lowCycle =
      highCycle +
      microsecondsToCycles(this.distanceCm * HC_SR04_ECHO_US_PER_CM);
    host.scheduleDigitalInputAtCycle(highCycle, this.echoPin, true);
    host.scheduleDigitalInputAtCycle(lowCycle, this.echoPin, false);
    this.responseUntilCycle = lowCycle;
  }
}

export function validateHcSr04DistanceCm(distanceCm: number): number {
  if (
    !Number.isFinite(distanceCm) ||
    distanceCm < HC_SR04_MIN_DISTANCE_CM ||
    distanceCm > HC_SR04_MAX_DISTANCE_CM
  ) {
    throw new RangeError(
      `HC-SR04 distance must be between ${HC_SR04_MIN_DISTANCE_CM} and ${HC_SR04_MAX_DISTANCE_CM} cm`,
    );
  }
  return distanceCm;
}

/**
 * Deterministic compiled-firmware boundary for the Arduino Uno.
 *
 * The class owns AVR8js CPU/peripheral state and exposes timestamped inputs,
 * GPIO transitions, ADC values, and serial lines. External circuit behavior is
 * deliberately evaluated by Arduino Blocks Lab's circuit runtime rather than
 * being guessed inside the CPU emulator.
 */
export class UnoFirmwareRuntime {
  private runner!: UnoAvrRunner;
  private adc!: AVRADC;
  private usart!: AVRUSART;
  private twi!: AVRTWI;
  private readonly peripheralHost: FirmwarePeripheralHost;
  private readonly peripheralConnections = new Map<
    FirmwarePeripheral,
    () => void
  >();
  private readonly gpioListeners = new Set<
    (event: FirmwareGpioEvent) => void
  >();
  private readonly twiSlaves = new Map<number, FirmwareTwiSlave>();
  private readonly firmwarePinStates = new Map<
    UnoDigitalPin,
    FirmwareDigitalPinState
  >();
  private activeTwiConnection?: {
    address: number;
    direction: FirmwareTwiDirection;
    slave: FirmwareTwiSlave;
  };
  private scheduledInputs: ScheduledInput[] = [];
  private digitalInputs = new Map<UnoDigitalPin, boolean>();
  private analogInputs = new Map<UnoAnalogPin, number>();
  private transitions: FirmwarePinTransition[] = [];
  private serialLog: FirmwareSerialEvent[] = [];
  private twiEvents: FirmwareTwiEvent[] = [];
  private partialSerialLine = "";
  private sequence = 0;
  private droppedEvents = 0;

  constructor(
    private readonly intelHex: string,
    options: UnoFirmwareRuntimeOptions = {},
  ) {
    this.peripheralHost = this.createPeripheralHost();
    this.initialize();
    for (const peripheral of options.peripherals ?? [])
      this.attachPeripheral(peripheral);
  }

  get cycles() {
    return this.runner.cpu.cycles;
  }

  get virtualTimeUs() {
    return (this.cycles / UNO_CLOCK_HZ) * 1_000_000;
  }

  reset(): UnoFirmwareSnapshot {
    this.scheduledInputs = [];
    this.digitalInputs.clear();
    this.analogInputs.clear();
    this.transitions = [];
    this.serialLog = [];
    this.twiEvents = [];
    this.activeTwiConnection = undefined;
    this.partialSerialLine = "";
    this.sequence = 0;
    this.droppedEvents = 0;
    this.initialize();
    for (const peripheral of this.peripheralConnections.keys())
      peripheral.reset?.(this.peripheralHost);
    return this.snapshot();
  }

  attachPeripheral(peripheral: FirmwarePeripheral): () => void {
    if (this.peripheralConnections.has(peripheral))
      throw new Error("Firmware peripheral is already attached");
    const disconnect =
      peripheral.connect(this.peripheralHost) ?? (() => undefined);
    this.peripheralConnections.set(peripheral, disconnect);
    return () => {
      const current = this.peripheralConnections.get(peripheral);
      if (!current) return;
      this.peripheralConnections.delete(peripheral);
      current();
    };
  }

  setDigitalInput(pin: string | number, value: boolean): void {
    const normalized = normalizeDigitalPin(pin);
    const mapped = unoPinForBoardPin(normalized);
    this.digitalInputs.set(normalized, value);
    this.runner.ports[mapped.port].setPin(mapped.pin, value);
    const state = this.firmwarePinStates.get(normalized);
    if (state && state.mode !== "output")
      this.firmwarePinStates.set(normalized, { ...state, value });
  }

  setAnalogInput(pin: string | number, value: number): void {
    const normalized = normalizeAnalogPin(pin);
    const bounded = clampAdc(value);
    const channel = Number(normalized.slice(1));
    this.analogInputs.set(normalized, bounded);
    this.adc.channelValues[channel] = (bounded / 1023) * this.adc.avcc;
  }

  scheduleDigitalInput(
    atMicroseconds: number,
    pin: string | number,
    value: boolean,
  ): void {
    this.schedule({
      sequence: this.sequence++,
      cycle: this.scheduledCycle(atMicroseconds),
      kind: "digital",
      pin: normalizeDigitalPin(pin),
      value,
    });
  }

  scheduleAnalogInput(
    atMicroseconds: number,
    pin: string | number,
    value: number,
  ): void {
    this.schedule({
      sequence: this.sequence++,
      cycle: this.scheduledCycle(atMicroseconds),
      kind: "analog",
      pin: normalizeAnalogPin(pin),
      value: clampAdc(value),
    });
  }

  scheduleSerialByte(atMicroseconds: number, value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new RangeError("Serial input must be one byte from 0 through 255");
    }
    this.schedule({
      sequence: this.sequence++,
      cycle: this.scheduledCycle(atMicroseconds),
      kind: "serial",
      value,
    });
  }

  advanceMicroseconds(durationUs: number): UnoFirmwareSnapshot {
    if (
      !Number.isFinite(durationUs) ||
      durationUs < 0 ||
      durationUs > MAX_FIRMWARE_ADVANCE_MICROSECONDS
    ) {
      throw new RangeError(
        `durationUs must be between 0 and ${MAX_FIRMWARE_ADVANCE_MICROSECONDS}`,
      );
    }

    const targetCycle =
      this.cycles + Math.round((durationUs / 1_000_000) * UNO_CLOCK_HZ);
    this.runToCycle(targetCycle);
    return this.snapshot();
  }

  snapshot(): UnoFirmwareSnapshot {
    const digitalPins: Partial<Record<UnoDigitalPin, FirmwareDigitalPinState>> =
      {};
    for (const pin of boardPins) digitalPins[pin] = this.digitalPinState(pin);

    return {
      cycles: this.cycles,
      virtualTimeUs: this.virtualTimeUs,
      digitalPins,
      analogInputs: Object.fromEntries(this.analogInputs) as Partial<
        Record<UnoAnalogPin, number>
      >,
      serialLog: this.serialLog.map((event) => ({ ...event })),
      transitions: this.transitions.map((event) => ({ ...event })),
      twiEvents: this.twiEvents.map((event) => ({ ...event })),
      partialSerialLine: this.partialSerialLine,
      droppedEvents: this.droppedEvents,
    };
  }

  drainTransitions(): FirmwarePinTransition[] {
    const result = this.transitions;
    this.transitions = [];
    return result;
  }

  drainSerialLog(): FirmwareSerialEvent[] {
    const result = this.serialLog;
    this.serialLog = [];
    return result;
  }

  drainTwiEvents(): FirmwareTwiEvent[] {
    const result = this.twiEvents;
    this.twiEvents = [];
    return result;
  }

  private initialize() {
    this.runner = new UnoAvrRunner(this.intelHex);
    this.adc = new AVRADC(this.runner.cpu, adcConfig);
    this.usart = new AVRUSART(this.runner.cpu, usart0Config, UNO_CLOCK_HZ);
    this.twi = new AVRTWI(this.runner.cpu, twiConfig, UNO_CLOCK_HZ);
    this.usart.onByteTransmit = (value) => this.captureSerialByte(value);
    this.twi.eventHandler = this.createTwiEventHandler();
    this.activeTwiConnection = undefined;
    this.firmwarePinStates.clear();
    for (const pin of boardPins)
      this.firmwarePinStates.set(pin, this.digitalPinState(pin));

    for (const port of ["B", "C", "D"] as const) {
      this.runner.ports[port].addListener(() =>
        this.handleGpioPortChange(port),
      );
    }

    for (const [pin, value] of this.digitalInputs)
      this.setDigitalInput(pin, value);
    for (const [pin, value] of this.analogInputs)
      this.setAnalogInput(pin, value);
  }

  private createPeripheralHost(): FirmwarePeripheralHost {
    const runtime = this;
    return {
      clockHz: UNO_CLOCK_HZ,
      get cycles() {
        return runtime.cycles;
      },
      get virtualTimeUs() {
        return runtime.virtualTimeUs;
      },
      getDigitalPinState(pin) {
        return runtime.digitalPinState(normalizeDigitalPin(pin));
      },
      setDigitalInput(pin, value) {
        runtime.setDigitalInput(pin, value);
      },
      scheduleDigitalInputAtCycle(cycle, pin, value) {
        if (!Number.isInteger(cycle) || cycle < 0) {
          throw new RangeError(
            "Scheduled input cycle must be a non-negative integer",
          );
        }
        runtime.schedule({
          sequence: runtime.sequence++,
          cycle: Math.max(runtime.cycles, cycle),
          kind: "digital",
          pin: normalizeDigitalPin(pin),
          value,
        });
      },
      scheduleDigitalInputAfterMicroseconds(delayUs, pin, value) {
        if (!Number.isFinite(delayUs) || delayUs < 0) {
          throw new RangeError(
            "Peripheral input delay must be a non-negative number",
          );
        }
        this.scheduleDigitalInputAtCycle(
          runtime.cycles + microsecondsToCycles(delayUs),
          pin,
          value,
        );
      },
      onGpioChange(listener) {
        runtime.gpioListeners.add(listener);
        return () => runtime.gpioListeners.delete(listener);
      },
      registerTwiSlave(slave) {
        validateTwiAddress(slave.address);
        if (runtime.twiSlaves.has(slave.address)) {
          throw new Error(
            `A TWI slave is already registered at address 0x${slave.address.toString(16)}`,
          );
        }
        runtime.twiSlaves.set(slave.address, slave);
        return () => {
          if (runtime.twiSlaves.get(slave.address) === slave)
            runtime.twiSlaves.delete(slave.address);
        };
      },
    };
  }

  private digitalPinState(pin: UnoDigitalPin): FirmwareDigitalPinState {
    const mapped = unoPinForBoardPin(pin);
    const state = this.runner.ports[mapped.port].pinState(mapped.pin);
    const mode: FirmwarePinMode =
      state === PinState.InputPullUp
        ? "input-pullup"
        : state === PinState.Input
          ? "input"
          : "output";
    const value =
      state === PinState.High
        ? true
        : state === PinState.Low
          ? false
          : (this.digitalInputs.get(pin) ?? state === PinState.InputPullUp);
    return { mode, value };
  }

  private handleGpioPortChange(port: UnoPortName): void {
    for (let bit = 0; bit < 8; bit += 1) {
      const pin = boardPinForUnoPin(port, bit);
      if (!pin) continue;
      const previous =
        this.firmwarePinStates.get(pin) ?? this.digitalPinState(pin);
      const current = this.digitalPinState(pin);
      if (!this.digitalInputs.has(pin) && current.mode !== "output") {
        this.runner.ports[port].setPin(bit, current.mode === "input-pullup");
      }
      if (previous.mode === current.mode && previous.value === current.value)
        continue;

      this.firmwarePinStates.set(pin, current);
      if (previous.value !== current.value) {
        this.captureTransition({
          pin,
          cycle: this.cycles,
          microseconds: this.virtualTimeUs,
          value: current.value,
        });
      }
      const event: FirmwareGpioEvent = {
        pin,
        cycle: this.cycles,
        microseconds: this.virtualTimeUs,
        previous: { ...previous },
        current: { ...current },
      };
      for (const listener of [...this.gpioListeners]) listener(event);
    }
  }

  private createTwiEventHandler(): TWIEventHandler {
    return {
      start: (repeated) => {
        this.captureTwiEvent({
          ...this.twiTimestamp(),
          type: "start",
          repeated,
        });
        this.twi.completeStart();
      },
      stop: () => {
        const event: FirmwareTwiStopEvent = {
          ...this.twiTimestamp(),
          type: "stop",
          address: this.activeTwiConnection?.address,
        };
        this.captureTwiEvent(event);
        const slave = this.activeTwiConnection?.slave;
        this.activeTwiConnection = undefined;
        try {
          slave?.onStop?.(event);
        } finally {
          this.twi.completeStop();
        }
      },
      connectToSlave: (address, write) => {
        const direction: FirmwareTwiDirection = write ? "write" : "read";
        const slave = this.twiSlaves.get(address);
        const base = {
          ...this.twiTimestamp(),
          type: "address" as const,
          address,
          direction,
        };
        const acknowledged =
          Boolean(slave) && slave!.onAddress?.(base) !== false;
        this.activeTwiConnection =
          acknowledged && slave ? { address, direction, slave } : undefined;
        this.captureTwiEvent({ ...base, acknowledged });
        this.twi.completeConnect(acknowledged);
      },
      writeByte: (value) => {
        const connection =
          this.activeTwiConnection?.direction === "write"
            ? this.activeTwiConnection
            : undefined;
        const base = {
          ...this.twiTimestamp(),
          type: "write" as const,
          address: connection?.address,
          value,
        };
        const acknowledged =
          Boolean(connection) &&
          connection!.slave.writeByte?.(value, base) !== false;
        this.captureTwiEvent({ ...base, acknowledged });
        this.twi.completeWrite(acknowledged);
      },
      readByte: (masterAcknowledged) => {
        const connection =
          this.activeTwiConnection?.direction === "read"
            ? this.activeTwiConnection
            : undefined;
        const base = {
          ...this.twiTimestamp(),
          type: "read" as const,
          address: connection?.address,
          masterAcknowledged,
        };
        const value = connection?.slave.readByte
          ? normalizeByte(connection.slave.readByte(base), "TWI slave read")
          : 0xff;
        this.captureTwiEvent({ ...base, value });
        this.twi.completeRead(value);
      },
    };
  }

  private twiTimestamp(): FirmwareTwiEventBase {
    return { cycle: this.cycles, microseconds: this.virtualTimeUs };
  }

  private scheduledCycle(atMicroseconds: number) {
    if (!Number.isFinite(atMicroseconds) || atMicroseconds < 0) {
      throw new RangeError(
        "Scheduled input time must be a non-negative number",
      );
    }
    return Math.max(
      this.cycles,
      Math.round((atMicroseconds / 1_000_000) * UNO_CLOCK_HZ),
    );
  }

  private schedule(input: ScheduledInput) {
    this.scheduledInputs.push(input);
    this.scheduledInputs.sort(
      (left, right) =>
        left.cycle - right.cycle || left.sequence - right.sequence,
    );
  }

  private runToCycle(targetCycle: number) {
    this.applyScheduledInputsThrough(Math.min(this.cycles, targetCycle));
    while (this.cycles < targetCycle) {
      this.runner.step();
      this.applyScheduledInputsThrough(Math.min(this.cycles, targetCycle));
    }
  }

  private applyScheduledInputsThrough(cycle: number): void {
    while (this.scheduledInputs[0] && this.scheduledInputs[0].cycle <= cycle) {
      this.applyInput(this.scheduledInputs.shift()!);
    }
  }

  private applyInput(input: ScheduledInput) {
    if (input.kind === "digital") this.setDigitalInput(input.pin, input.value);
    else if (input.kind === "analog")
      this.setAnalogInput(input.pin, input.value);
    else this.usart.writeByte(input.value);
  }

  private captureTransition(event: FirmwarePinTransition) {
    if (this.transitions.length >= MAX_CAPTURED_EVENTS) {
      this.transitions.shift();
      this.droppedEvents += 1;
    }
    this.transitions.push(event);
  }

  private captureTwiEvent(event: FirmwareTwiEvent): void {
    if (this.twiEvents.length >= MAX_CAPTURED_EVENTS) {
      this.twiEvents.shift();
      this.droppedEvents += 1;
    }
    this.twiEvents.push(event);
  }

  private captureSerialByte(value: number) {
    if (value === 10) {
      const text = this.partialSerialLine.endsWith("\r")
        ? this.partialSerialLine.slice(0, -1)
        : this.partialSerialLine;
      this.partialSerialLine = "";
      if (this.serialLog.length >= MAX_CAPTURED_EVENTS) {
        this.serialLog.shift();
        this.droppedEvents += 1;
      }
      this.serialLog.push({
        cycle: this.cycles,
        microseconds: this.virtualTimeUs,
        text,
      });
      return;
    }
    this.partialSerialLine += String.fromCharCode(value);
  }
}

function normalizeDigitalPin(value: string | number): UnoDigitalPin {
  const mapped = unoPinForBoardPin(value);
  const pin = boardPinForUnoPin(mapped.port, mapped.pin);
  if (!pin)
    throw new RangeError(`Unsupported Arduino Uno pin: ${String(value)}`);
  return pin;
}

function normalizeAnalogPin(value: string | number): UnoAnalogPin {
  const normalized = String(value).trim().toUpperCase();
  if (/^A[0-5]$/u.test(normalized)) return normalized as UnoAnalogPin;
  const numeric = Number(normalized.replace(/^A/u, ""));
  if (Number.isInteger(numeric) && numeric >= 0 && numeric <= 5)
    return `A${numeric}` as UnoAnalogPin;
  throw new RangeError(`Unsupported Arduino Uno analog pin: ${String(value)}`);
}

function clampAdc(value: number) {
  if (!Number.isFinite(value))
    throw new RangeError("ADC input must be a finite number");
  return Math.max(0, Math.min(1023, Math.round(value)));
}

function microsecondsToCycles(value: number): number {
  return Math.round((value / 1_000_000) * UNO_CLOCK_HZ);
}

function validateTwiAddress(address: number): void {
  if (!Number.isInteger(address) || address < 0 || address > 0x7f) {
    throw new RangeError("TWI slave address must be a 7-bit integer");
  }
}

function normalizeByte(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new RangeError(`${label} must be one byte from 0 through 255`);
  }
  return value;
}
