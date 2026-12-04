export type PinValue = string | number | boolean;

export type PinMap = Record<string, PinValue>;

export type PartPropertyValue = PinValue | null;

export type PartProperties = Record<string, PartPropertyValue>;

export type BoardDefinition = {
  id: string;
  name: string;
  fqbn: string;
  family: "avr" | "megaavr" | "renesas" | "esp32" | "other";
  digitalPins: string[];
  analogPins: string[];
  pwmPins: string[];
  i2cPins?: { sda: string; scl: string };
  spiPins?: { mosi: string; miso: string; sck: string };
};

export type LibraryDependency = {
  name: string;
  installName?: string;
  version?: string;
};

export type WiringHint = {
  label: string;
  from: string;
  to: string;
  note?: string;
};

export type RuntimeTemplate = {
  includes?: string[];
  globals?: string[];
  setup?: string[];
  loop?: string[];
  libraries?: LibraryDependency[];
};

export type ComponentCategory =
  | "output"
  | "input"
  | "sensor"
  | "display"
  | "motion"
  | "communication"
  | "power";

/**
 * Describes how an Arduino board uses a component pin. This is deliberately
 * board-centric so simulator controls can distinguish pins that students may
 * drive (inputs) from pins that the sketch drives (outputs).
 */
export type BoardPinDirection =
  | "input"
  | "input-pullup"
  | "output"
  | "bidirectional"
  | "bus"
  | "power"
  | "ground"
  | "configuration";

export type ElectricalSignalType =
  | "digital"
  | "analog"
  | "pwm"
  | "power"
  | "ground"
  | "i2c"
  | "spi"
  | "uart"
  | "passive"
  | "mixed"
  | "unknown";

export type ElectricalDirection =
  | "input"
  | "output"
  | "bidirectional"
  | "passive"
  | "source"
  | "sink"
  | "not-applicable"
  | "unknown";

export type ElectricalDescriptor = {
  signalType: ElectricalSignalType;
  direction: ElectricalDirection;
  nominalVoltage?: number;
  minimumVoltage?: number;
  maximumVoltage?: number;
  pull?: "up" | "down" | "none";
};

export type CapabilityState = "supported" | "partial" | "unsupported" | "planned";

export type CapabilitySupport = {
  state: CapabilityState;
  reason?: string;
  features?: string[];
};

export type ComponentCapabilities = {
  visual: CapabilitySupport;
  simulation: CapabilitySupport;
};

export type ComponentVisualDescriptor = {
  renderer: "builtin" | "web-component" | "svg" | "custom";
  rendererId: string;
  version?: string;
  properties?: PartProperties;
};

export type ComponentSimulationDescriptor = {
  kind: "digital" | "analog" | "protocol" | "hybrid" | "custom";
  modelId: string;
  version?: string;
  parameters?: PartProperties;
};

export type ComponentDefinition = {
  id: string;
  name: string;
  category: ComponentCategory;
  description: string;
  defaultPins: PinMap;
  pinLabels: Record<string, string>;
  boardPinDirections?: Record<string, BoardPinDirection>;
  wiring: WiringHint[];
  runtime?: RuntimeTemplate;
  simulatorHints?: string[];
  capabilities?: ComponentCapabilities;
  visual?: ComponentVisualDescriptor;
  simulation?: ComponentSimulationDescriptor;
};

export type ComponentInstance = {
  id: string;
  componentId: string;
  label: string;
  pins: PinMap;
  values?: PartProperties;
  configuration?: PartProperties;
};

export function retainedProgramPinField(componentId: string, terminal: string) {
  if (terminal === "signal" && componentId === "led") return "ledProgramPin";
  if (terminal === "signal" && componentId === "button") return "buttonProgramPin";
  if (terminal === "signal" && componentId === "potentiometer") return "potentiometerProgramPin";
  if (terminal === "signal" && componentId === "servo") return "servoProgramPin";
  if (terminal === "signal" && componentId === "neopixel-strip") return "neoPixelProgramPin";
  if (terminal === "signal" && componentId === "buzzer") return "buzzerProgramPin";
  if (terminal === "signal" && (componentId === "dht11" || componentId === "dht22")) return "dhtProgramPin";
  if (componentId === "ultrasonic-hcsr04") {
    if (terminal === "trigger") return "triggerProgramPin";
    if (terminal === "echo") return "echoProgramPin";
  }
}

export function componentProgramPin(component: ComponentInstance, terminal: string): PinValue | undefined {
  const connectedPin = component.pins[terminal];
  if (connectedPin !== undefined && String(connectedPin).trim().toUpperCase() !== "NC") return connectedPin;
  const field = retainedProgramPinField(component.componentId, terminal);
  const retainedPin = field ? component.configuration?.[field] : undefined;
  if (typeof retainedPin === "number" && Number.isSafeInteger(retainedPin) && retainedPin >= 0) return retainedPin;
  if (typeof retainedPin === "string" && /^(?:[AD])?\d+$/u.test(retainedPin)) return retainedPin;
  return connectedPin;
}

export type BlockValueType = "boolean" | "number" | "string" | "color" | "component" | "pin";

export type BlockInputDefinition = {
  id: string;
  label: string;
  type: BlockValueType;
  defaultValue?: PinValue;
  componentCategory?: ComponentCategory;
};

export type BlockDefinition = {
  id: string;
  label: string;
  category: "logic" | "input" | "output" | "display" | "timing" | "serial" | "motion" | "communication";
  kind: ProgramStep["kind"];
  inputs: BlockInputDefinition[];
  description: string;
};

export type ProgramStep =
  | { kind: "digital-write"; componentId?: string; pin?: PinValue; value: "HIGH" | "LOW" | boolean }
  | { kind: "digital-if-write"; inputPin: PinValue; expectedValue: "HIGH" | "LOW"; outputPin: PinValue; outputValue: "HIGH" | "LOW" }
  | { kind: "if-pin"; pin: PinValue; expectedValue: "HIGH" | "LOW"; then: ProgramStep[] }
  | { kind: "if-pin-else"; pin: PinValue; expectedValue: "HIGH" | "LOW"; then: ProgramStep[]; else?: ProgramStep[] }
  | { kind: "repeat"; count: number | string; body: ProgramStep[] }
  | { kind: "while-pin"; pin: PinValue; expectedValue: "HIGH" | "LOW"; body: ProgramStep[] }
  | { kind: "digital-toggle"; pin: PinValue }
  | { kind: "pin-mode"; pin: PinValue; mode: "INPUT" | "OUTPUT" | "INPUT_PULLUP"; }
  | { kind: "analog-write"; componentId?: string; pin?: PinValue; value: number | string }
  | { kind: "delay"; ms: number }
  | { kind: "delay-microseconds"; us: number }
  | { kind: "serial-echo" }
  | { kind: "serial-print"; value: string; newline?: boolean }
  | { kind: "read-analog-serial"; componentId?: string; pin?: PinValue; label?: string }
  | { kind: "read-digital-serial"; componentId?: string; pin?: PinValue; label?: string }
  | { kind: "button-controls-led"; buttonId: string; ledId: string }
  | { kind: "potentiometer-controls-servo"; potentiometerId: string; servoId: string }
  | { kind: "servo-write"; componentId: string; angle: number | string }
  | { kind: "dc-motor-write"; componentId: string; direction: "forward" | "reverse" | "stop"; speed: number | string }
  | { kind: "joystick-serial"; componentId: string }
  | { kind: "rgb-write"; componentId: string; red: number; green: number; blue: number }
  | { kind: "ultrasonic-serial"; componentId: string; label?: string }
  | { kind: "dht-serial"; componentId: string }
  | { kind: "lcd-print"; componentId: string; text: string; column?: number; row?: number; clear?: boolean }
  | { kind: "oled-print"; componentId: string; text: string; x?: number; y?: number; clear?: boolean }
  | { kind: "neopixel-fill"; componentId: string; red: number; green: number; blue: number }
  | { kind: "tone"; componentId: string; frequency: number; duration?: number }
  | { kind: "tone-stop"; componentId: string }
  | { kind: "relay-write"; componentId: string; value: "HIGH" | "LOW" | boolean }
  | { kind: "ir-read-serial"; componentId: string };

export type ProjectSchemaVersion = "1.0.0" | "1.1.0" | "2.0.0";

export type ProjectDocument = {
  schemaVersion: ProjectSchemaVersion;
  name: string;
  boardId: string;
  components: ComponentInstance[];
  program: ProgramStep[];
  blocksXml?: string;
  generatedSketch?: string;
  lessonId?: string;
  dependencies?: string[];
  pinAssignments?: PinAssignment[];
  componentPlacement?: ComponentPlacement[];
  connections?: CircuitConnection[];
  nets?: CircuitNet[];
  simulationState?: SimulationState;
};

export type PinAssignment = {
  id: string;
  componentId: string;
  pin: string;
  boardPin: string;
};

export type ComponentPlacement = {
  componentId: string;
  x: number;
  y: number;
  rotation?: number;
  layer?: "board" | "breadboard" | "three-d";
  orientation?: ComponentOrientation;
  label?: ComponentPlacementLabel;
  zIndex?: number;
  locked?: boolean;
};

export type CircuitPoint = {
  x: number;
  y: number;
};

export type ComponentOrientation = {
  rotation: number;
  flipHorizontal?: boolean;
  flipVertical?: boolean;
};

export type ComponentPlacementLabel = {
  text: string;
  visible: boolean;
  offset?: CircuitPoint;
};

type CircuitEndpointBase = {
  id: string;
  electrical?: ElectricalDescriptor;
};

export type BoardPinEndpoint = CircuitEndpointBase & {
  kind: "board-pin";
  boardId: string;
  pin: string;
};

export type ComponentPinEndpoint = CircuitEndpointBase & {
  kind: "component-pin";
  componentId: string;
  pin: string;
};

export type BreadboardHoleEndpoint = CircuitEndpointBase & {
  kind: "breadboard-hole";
  breadboardId: string;
  hole: string;
};

export type BreadboardRailEndpoint = CircuitEndpointBase & {
  kind: "breadboard-rail";
  breadboardId: string;
  rail: "positive" | "negative";
  segment?: string;
};

export type LooseEndEndpoint = CircuitEndpointBase & {
  kind: "loose-end";
  x: number;
  y: number;
  label?: string;
};

export type CircuitEndpoint =
  | BoardPinEndpoint
  | ComponentPinEndpoint
  | BreadboardHoleEndpoint
  | BreadboardRailEndpoint
  | LooseEndEndpoint;

export type CircuitWire = {
  id: string;
  fromEndpointId: string;
  toEndpointId: string;
  color: string;
  controlPoints: CircuitPoint[];
};

export type CircuitNet = {
  id: string;
  label?: string;
  electrical?: ElectricalDescriptor;
  endpoints: CircuitEndpoint[];
  wires: CircuitWire[];
};

/** @deprecated Version 2 projects use CircuitNet endpoints. */
export type CircuitConnection = {
  id: string;
  componentId: string;
  pin: string;
  boardPin: string;
};

export type SimulationState = {
  pinValues?: Record<string, PinValue>;
  componentState?: Record<string, Record<string, PinValue>>;
  serialLog?: string[];
  running?: boolean;
  stepIndex?: number;
  delayRemainingMs?: number;
};

export type LessonStepAction = "build" | "wire" | "code" | "test" | "quick-preview" | "compiled-preview" | "pin-timing" | "upload" | "reflect";

export type LessonStep = {
  title: string;
  detail: string;
  action?: LessonStepAction;
  checklist?: string[];
};

export type LessonDefinition = {
  id: string;
  title: string;
  level: "icon" | "word" | "text";
  goal: string;
  minutes?: number;
  concepts?: string[];
  materials?: string[];
  steps?: LessonStep[];
  success?: string[];
  teacherNotes?: string[];
  starterProject: ProjectDocument;
};

export type ExtensionManifest = {
  formatVersion: "1.0.0";
  id: string;
  name: string;
  version: string;
  boards?: BoardDefinition[];
  components?: ComponentDefinition[];
  blocks?: BlockDefinition[];
  lessons?: LessonDefinition[];
};

export type Catalog = {
  boards: BoardDefinition[];
  components: ComponentDefinition[];
  blocks: BlockDefinition[];
  lessons: LessonDefinition[];
};
