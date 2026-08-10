import {
  AVRIOPort,
  AVRTimer,
  CPU,
  avrInstruction,
  portBConfig,
  portCConfig,
  portDConfig,
  timer0Config,
  timer1Config,
  timer2Config
} from "avr8js";

export const UNO_CLOCK_HZ = 16_000_000;
export const ATMEGA328P_FLASH_BYTES = 32 * 1024;
export const UNO_BUILTIN_LED = { port: "B", pin: 5 } as const;

export type UnoPortName = "B" | "C" | "D";

export interface UnoPin {
  port: UnoPortName;
  pin: number;
}

export interface PinTransition extends UnoPin {
  cycle: number;
  microseconds: number;
  level: "low" | "high";
}

export interface TransitionRunOptions {
  count: number;
  maxCycles: number;
}

/**
 * Decodes an Intel HEX firmware image into erased AVR flash memory.
 *
 * Data, EOF, extended-segment, and extended-linear-address records are
 * supported. Start-address records are valid metadata but do not change AVR
 * reset behavior, so they are intentionally ignored.
 */
export function decodeIntelHex(source: string, flashBytes = ATMEGA328P_FLASH_BYTES): Uint8Array {
  if (!Number.isInteger(flashBytes) || flashBytes <= 0 || flashBytes % 2 !== 0) {
    throw new RangeError("flashBytes must be a positive, even integer");
  }

  const flash = new Uint8Array(flashBytes);
  flash.fill(0xff);

  const lines = source
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error("Intel HEX input is empty");
  }

  let addressBase = 0;
  let sawData = false;
  let sawEndOfFile = false;

  for (const [lineIndex, line] of lines.entries()) {
    const lineNumber = lineIndex + 1;
    if (!line.startsWith(":")) {
      throw new Error(`Invalid Intel HEX record at line ${lineNumber}: missing ':'`);
    }

    const encoded = line.slice(1);
    if (encoded.length % 2 !== 0 || !/^[\da-f]+$/iu.test(encoded)) {
      throw new Error(`Invalid Intel HEX bytes at line ${lineNumber}`);
    }

    const bytes = Uint8Array.from(encoded.match(/.{2}/gu) ?? [], (pair) => Number.parseInt(pair, 16));
    const byteCount = bytes[0];
    if (byteCount === undefined || bytes.length !== byteCount + 5) {
      throw new Error(`Invalid Intel HEX length at line ${lineNumber}`);
    }

    const checksum = bytes.reduce((sum, value) => sum + value, 0) & 0xff;
    if (checksum !== 0) {
      throw new Error(`Invalid Intel HEX checksum at line ${lineNumber}`);
    }

    const recordAddress = ((bytes[1] ?? 0) << 8) | (bytes[2] ?? 0);
    const recordType = bytes[3];
    const data = bytes.slice(4, 4 + byteCount);

    if (sawEndOfFile) {
      throw new Error(`Intel HEX record found after EOF at line ${lineNumber}`);
    }

    switch (recordType) {
      case 0x00: {
        const start = addressBase + recordAddress;
        const end = start + data.length;
        if (start < 0 || end > flash.length) {
          throw new RangeError(`Intel HEX data exceeds ${flash.length}-byte flash at line ${lineNumber}`);
        }
        flash.set(data, start);
        sawData = true;
        break;
      }
      case 0x01:
        if (byteCount !== 0) {
          throw new Error(`Invalid Intel HEX EOF record at line ${lineNumber}`);
        }
        sawEndOfFile = true;
        break;
      case 0x02:
        if (data.length !== 2) {
          throw new Error(`Invalid Intel HEX segment-address record at line ${lineNumber}`);
        }
        addressBase = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) << 4;
        break;
      case 0x04:
        if (data.length !== 2) {
          throw new Error(`Invalid Intel HEX linear-address record at line ${lineNumber}`);
        }
        addressBase = (((data[0] ?? 0) << 8) | (data[1] ?? 0)) * 0x1_0000;
        break;
      case 0x03:
      case 0x05:
        break;
      default:
        throw new Error(`Unsupported Intel HEX record type 0x${recordType?.toString(16)} at line ${lineNumber}`);
    }
  }

  if (!sawData) {
    throw new Error("Intel HEX input contains no firmware data");
  }
  if (!sawEndOfFile) {
    throw new Error("Intel HEX input is missing an EOF record");
  }

  return flash;
}

/**
 * Minimal ATmega328P/Uno execution harness.
 *
 * It intentionally models only the CPU, GPIO B/C/D, and timers 0/1/2. External
 * components and net behavior belong to the product simulation layer described
 * in ADR-0001, rather than being hidden inside this firmware runner.
 */
export class UnoAvrRunner {
  readonly cpu: CPU;
  readonly ports: Readonly<Record<UnoPortName, AVRIOPort>>;
  private readonly timers: readonly [AVRTimer, AVRTimer, AVRTimer];

  constructor(hexFirmware: string) {
    const flash = decodeIntelHex(hexFirmware);
    this.cpu = new CPU(new Uint16Array(flash.buffer, flash.byteOffset, flash.byteLength / 2));

    const portB = new AVRIOPort(this.cpu, portBConfig);
    const portC = new AVRIOPort(this.cpu, portCConfig);
    const portD = new AVRIOPort(this.cpu, portDConfig);
    this.ports = { B: portB, C: portC, D: portD };

    // Keep strong references because each peripheral installs CPU hooks/events.
    this.timers = [
      new AVRTimer(this.cpu, timer0Config),
      new AVRTimer(this.cpu, timer1Config),
      new AVRTimer(this.cpu, timer2Config)
    ];
  }

  step(): void {
    avrInstruction(this.cpu);
    this.cpu.tick();
  }

  runCycles(cycleBudget: number): number {
    if (!Number.isInteger(cycleBudget) || cycleBudget < 0) {
      throw new RangeError("cycleBudget must be a non-negative integer");
    }

    const stopAt = this.cpu.cycles + cycleBudget;
    while (this.cpu.cycles < stopAt) {
      this.step();
    }
    return this.cpu.cycles;
  }

  runUntilTransitions(pin: UnoPin, options: TransitionRunOptions): PinTransition[] {
    validatePin(pin);
    if (!Number.isInteger(options.count) || options.count <= 0) {
      throw new RangeError("count must be a positive integer");
    }
    if (!Number.isInteger(options.maxCycles) || options.maxCycles <= 0) {
      throw new RangeError("maxCycles must be a positive integer");
    }

    const transitions: PinTransition[] = [];
    const port = this.ports[pin.port];
    const mask = 1 << pin.pin;
    const listener = (value: number, oldValue: number) => {
      const high = (value & mask) !== 0;
      if (high === ((oldValue & mask) !== 0)) return;
      transitions.push({
        ...pin,
        cycle: this.cpu.cycles,
        microseconds: (this.cpu.cycles / UNO_CLOCK_HZ) * 1_000_000,
        level: high ? "high" : "low"
      });
    };

    const stopAt = this.cpu.cycles + options.maxCycles;
    port.addListener(listener);
    try {
      while (transitions.length < options.count && this.cpu.cycles < stopAt) {
        this.step();
      }
    } finally {
      port.removeListener(listener);
    }

    if (transitions.length < options.count) {
      throw new Error(
        `Observed ${transitions.length}/${options.count} transitions on PORT${pin.port}${pin.pin} within ${options.maxCycles} cycles`
      );
    }

    return transitions;
  }
}

function validatePin(pin: UnoPin): void {
  if (!Number.isInteger(pin.pin) || pin.pin < 0 || pin.pin > 7) {
    throw new RangeError("AVR port pin must be an integer from 0 through 7");
  }
}

export * from "./firmwareRuntime";
