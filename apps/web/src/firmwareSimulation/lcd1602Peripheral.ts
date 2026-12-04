import type {
  FirmwarePeripheral,
  FirmwarePeripheralHost,
  FirmwareTwiSlave,
} from "@abl/avr-simulator";

const PCF8574_RS = 0x01;
const PCF8574_ENABLE = 0x04;
const PCF8574_BACKLIGHT = 0x08;
const MAX_LCD_COLUMNS = 40;
const MAX_LCD_ROWS = 4;
const DDRAM_ROW_OFFSETS = [0x00, 0x40, 0x14, 0x54] as const;

export type Pcf8574Lcd1602Options = {
  address: number;
  columns: number;
  rows: number;
};

export type Pcf8574Lcd1602Snapshot = {
  text: string;
  lines: string[];
  backlight: boolean;
  initialized: boolean;
  displayChanged: boolean;
};

type PendingNibble = {
  value: number;
  data: boolean;
};

/**
 * PCF8574 + HD44780 state model for the byte stream emitted by
 * LiquidCrystal_I2C. It decodes data on the expander enable falling edge,
 * including the controller's 8-bit-to-4-bit initialization sequence.
 */
export class Pcf8574Lcd1602Peripheral implements FirmwarePeripheral {
  private deviceAddress: number;
  private host?: FirmwarePeripheralHost;
  private unregister?: () => void;
  readonly columns: number;
  readonly rows: number;
  private cells: string[] = [];
  private cursorAddress = 0;
  private entryIncrement = true;
  private previousExpander = 0;
  private fourBitMode = false;
  private pendingNibble?: PendingNibble;
  private backlight = false;
  private displayChanged = false;

  constructor(options: Pcf8574Lcd1602Options) {
    validateAddress(options.address);
    if (!Number.isInteger(options.columns) || options.columns < 1 || options.columns > MAX_LCD_COLUMNS) {
      throw new RangeError(`LCD columns must be an integer from 1 through ${MAX_LCD_COLUMNS}`);
    }
    if (!Number.isInteger(options.rows) || options.rows < 1 || options.rows > MAX_LCD_ROWS) {
      throw new RangeError(`LCD rows must be an integer from 1 through ${MAX_LCD_ROWS}`);
    }
    this.deviceAddress = options.address;
    this.columns = options.columns;
    this.rows = options.rows;
    this.clearCells();
  }

  connect(host: FirmwarePeripheralHost): () => void {
    if (this.host) throw new Error("LCD peripheral is already connected");
    this.unregister = this.registerAt(host, this.deviceAddress);
    this.host = host;
    let connected = true;
    return () => {
      if (!connected) return;
      connected = false;
      this.unregister?.();
      this.unregister = undefined;
      this.host = undefined;
    };
  }

  get address(): number {
    return this.deviceAddress;
  }

  setAddress(address: number): void {
    validateAddress(address);
    if (address === this.deviceAddress) return;
    const unregister = this.host && this.registerAt(this.host, address);
    this.unregister?.();
    this.unregister = unregister;
    this.deviceAddress = address;
  }

  private registerAt(host: FirmwarePeripheralHost, address: number): () => void {
    const slave: FirmwareTwiSlave = {
      address,
      writeByte: (value) => {
        this.writeExpander(value);
        return true;
      },
    };
    return host.registerTwiSlave(slave);
  }

  reset(): void {
    this.cursorAddress = 0;
    this.entryIncrement = true;
    this.previousExpander = 0;
    this.fourBitMode = false;
    this.pendingNibble = undefined;
    this.backlight = false;
    this.displayChanged = false;
    this.clearCells();
  }

  snapshot(): Pcf8574Lcd1602Snapshot {
    const lines = Array.from({ length: this.rows }, (_, row) =>
      this.cells
        .slice(row * this.columns, (row + 1) * this.columns)
        .join("")
        .trimEnd(),
    );
    return {
      text: lines.join("\n").replace(/\n+$/u, ""),
      lines,
      backlight: this.backlight,
      initialized: this.fourBitMode,
      displayChanged: this.displayChanged,
    };
  }

  private clearCells(): void {
    this.cells = Array(this.columns * this.rows).fill(" ") as string[];
  }

  private writeExpander(value: number): void {
    const bounded = value & 0xff;
    this.backlight = (bounded & PCF8574_BACKLIGHT) !== 0;
    const wasEnabled = (this.previousExpander & PCF8574_ENABLE) !== 0;
    const enabled = (bounded & PCF8574_ENABLE) !== 0;
    const latched = this.previousExpander;
    this.previousExpander = bounded;
    if (!wasEnabled || enabled) return;

    const nibble = (latched >> 4) & 0x0f;
    const data = (latched & PCF8574_RS) !== 0;
    this.acceptNibble(nibble, data);
  }

  private acceptNibble(value: number, data: boolean): void {
    if (!this.fourBitMode) {
      if (!data && value === 0x02) {
        this.fourBitMode = true;
        this.pendingNibble = undefined;
      }
      return;
    }

    if (!this.pendingNibble) {
      this.pendingNibble = { value, data };
      return;
    }
    if (this.pendingNibble.data !== data) {
      this.pendingNibble = { value, data };
      return;
    }

    const byte = (this.pendingNibble.value << 4) | value;
    this.pendingNibble = undefined;
    if (data) this.writeCharacter(byte);
    else this.applyCommand(byte);
  }

  private applyCommand(command: number): void {
    if (command === 0x01) {
      this.clearCells();
      this.cursorAddress = 0;
      this.displayChanged = true;
      return;
    }
    if (command === 0x02) {
      this.cursorAddress = 0;
      return;
    }
    if ((command & 0x80) !== 0) {
      this.cursorAddress = command & 0x7f;
      return;
    }
    if ((command & 0xfc) === 0x04) {
      this.entryIncrement = (command & 0x02) !== 0;
    }
  }

  private writeCharacter(value: number): void {
    const cell = this.cellIndex(this.cursorAddress);
    if (cell !== undefined) {
      this.cells[cell] = value >= 0x20 && value <= 0x7e ? String.fromCharCode(value) : "?";
      this.displayChanged = true;
    }
    this.cursorAddress = (this.cursorAddress + (this.entryIncrement ? 1 : -1)) & 0x7f;
  }

  private cellIndex(address: number): number | undefined {
    for (let row = 0; row < this.rows; row += 1) {
      const offset = DDRAM_ROW_OFFSETS[row];
      if (offset === undefined || address < offset || address >= offset + this.columns) continue;
      return row * this.columns + address - offset;
    }
    return undefined;
  }
}

function validateAddress(address: number): void {
  if (!Number.isInteger(address) || address < 0 || address > 0x7f) {
    throw new RangeError("LCD I2C address must be a 7-bit integer");
  }
}
