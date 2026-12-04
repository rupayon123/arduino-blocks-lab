import type {
  BlockDefinition,
  BoardPinDirection,
  BoardDefinition,
  Catalog,
  ComponentCapabilities,
  ComponentDefinition,
  ComponentInstance,
  ComponentSimulationDescriptor,
  ComponentVisualDescriptor,
  ExtensionManifest,
  LessonDefinition,
  LessonStep,
  LibraryDependency,
  PartProperties,
  PinMap,
  ProjectDocument
} from "@abl/block-schema";

export const boards: BoardDefinition[] = [
  {
    id: "arduino-uno",
    name: "Arduino Uno",
    fqbn: "arduino:avr:uno",
    family: "avr",
    digitalPins: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"],
    analogPins: ["A0", "A1", "A2", "A3", "A4", "A5"],
    pwmPins: ["3", "5", "6", "9", "10", "11"],
    i2cPins: { sda: "A4", scl: "A5" },
    spiPins: { mosi: "11", miso: "12", sck: "13" }
  },
  {
    id: "arduino-nano",
    name: "Arduino Nano",
    fqbn: "arduino:avr:nano",
    family: "avr",
    digitalPins: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"],
    analogPins: ["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"],
    pwmPins: ["3", "5", "6", "9", "10", "11"],
    i2cPins: { sda: "A4", scl: "A5" },
    spiPins: { mosi: "11", miso: "12", sck: "13" }
  },
  {
    id: "arduino-mega",
    name: "Arduino Mega 2560",
    fqbn: "arduino:avr:mega",
    family: "avr",
    digitalPins: Array.from({ length: 54 }, (_, index) => String(index)),
    analogPins: Array.from({ length: 16 }, (_, index) => `A${index}`),
    pwmPins: ["2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "44", "45", "46"],
    i2cPins: { sda: "20", scl: "21" },
    spiPins: { mosi: "51", miso: "50", sck: "52" }
  }
];

const WOKWI_ELEMENTS_VERSION = "1.9.2";

const wokwiVisual = (
  rendererId: string,
  options: {
    renderer?: ComponentVisualDescriptor["renderer"];
    properties?: PartProperties;
    approximationReason?: string;
  } = {}
): Pick<ComponentDefinition, "capabilities" | "visual"> => ({
  capabilities: {
    visual: options.approximationReason
      ? {
          state: "partial",
          reason: options.approximationReason,
          features: ["locally bundled", "breadboard visual"]
        }
      : {
          state: "supported",
          features: ["locally bundled", "breadboard visual"]
        },
    simulation: {
      state: "partial",
      reason: "Arduino Blocks Lab drives this visual from its own teaching runtime; the renderer does not provide electrical simulation."
    }
  },
  visual: {
    renderer: options.renderer ?? "web-component",
    rendererId,
    version: WOKWI_ELEMENTS_VERSION,
    ...(options.properties ? { properties: options.properties } : {})
  }
});

const c = (definition: ComponentDefinition): ComponentDefinition => ({
  ...definition,
  capabilities: definition.capabilities ?? {
    visual: {
      state: "partial",
      reason: "The current circuit studio uses a generic educational part renderer."
    },
    simulation: {
      state: "partial",
      reason: "The current runtime models supported teaching behaviors rather than full electrical behavior."
    }
  },
  visual: definition.visual ?? {
    renderer: "builtin",
    rendererId: "circuit-studio-generic"
  },
  simulation: definition.simulation ?? {
    kind: "custom",
    modelId: `ir.${definition.id}`
  }
});

export const components: ComponentDefinition[] = [
  c({
    id: "led",
    name: "LED",
    category: "output",
    description: "Single digital LED output.",
    defaultPins: { signal: 13 },
    pinLabels: { signal: "Digital pin", ground: "GND" },
    boardPinDirections: { signal: "output", ground: "ground" },
    wiring: [
      { label: "Signal", from: "long LED leg through 220 ohm resistor", to: "D{{pins.signal}}" },
      { label: "Ground", from: "short LED leg", to: "GND" }
    ],
    ...wokwiVisual("wokwi-led"),
    runtime: {
      setup: ["pinMode({{pins.signal}}, OUTPUT);"]
    },
    simulatorHints: ["Use Wokwi LED or a real 5mm LED with a resistor."]
  }),
  c({
    id: "resistor",
    name: "Resistor",
    category: "power",
    description: "Current-limiting resistor for LEDs and safe signal wiring.",
    defaultPins: { a: "NC", b: "NC", resistance: 220 },
    pinLabels: { a: "Lead 1", b: "Lead 2", resistance: "Resistance (ohms)" },
    boardPinDirections: { a: "bidirectional", b: "bidirectional", resistance: "configuration" },
    wiring: [
      { label: "Lead 1", from: "either resistor lead", to: "signal or power-side net" },
      { label: "Lead 2", from: "the other resistor lead", to: "the LED or load" }
    ],
    ...wokwiVisual("wokwi-resistor", { properties: { value: "220" } }),
    capabilities: {
      visual: {
        state: "supported",
        features: ["locally bundled", "breadboard visual", "value label"]
      },
      simulation: {
        state: "partial",
        reason: "The teaching runtime validates series placement and resistance ranges; it does not solve continuous analog current."
      }
    },
    simulation: {
      kind: "analog",
      modelId: "electrical.resistor",
      version: "1.0.0",
      parameters: { resistance: 220 }
    },
    simulatorHints: ["Use 220 to 1000 ohms for a typical indicator LED on a 5V Arduino."]
  }),
  c({
    id: "rgb-led",
    name: "RGB LED",
    category: "output",
    description: "Three PWM pins control red, green, and blue.",
    defaultPins: { red: 9, green: 10, blue: 11 },
    pinLabels: { red: "Red PWM", green: "Green PWM", blue: "Blue PWM", ground: "GND" },
    boardPinDirections: { red: "output", green: "output", blue: "output", ground: "ground" },
    wiring: [
      { label: "Red", from: "red leg through resistor", to: "D{{pins.red}}" },
      { label: "Green", from: "green leg through resistor", to: "D{{pins.green}}" },
      { label: "Blue", from: "blue leg through resistor", to: "D{{pins.blue}}" },
      { label: "Ground", from: "common cathode", to: "GND" }
    ],
    runtime: {
      setup: ["pinMode({{pins.red}}, OUTPUT);", "pinMode({{pins.green}}, OUTPUT);", "pinMode({{pins.blue}}, OUTPUT);"]
    }
  }),
  c({
    id: "button",
    name: "Button",
    category: "input",
    description: "Momentary pushbutton using the internal pull-up resistor.",
    defaultPins: { signal: 2, ground: "GND" },
    pinLabels: { signal: "Digital pin", ground: "GND" },
    boardPinDirections: { signal: "input-pullup", ground: "ground" },
    wiring: [
      { label: "Signal", from: "one side of button", to: "D{{pins.signal}}" },
      { label: "Ground", from: "opposite side", to: "GND" }
    ],
    ...wokwiVisual("wokwi-pushbutton"),
    runtime: {
      setup: ["pinMode({{pins.signal}}, INPUT_PULLUP);"]
    }
  }),
  c({
    id: "potentiometer",
    name: "Potentiometer",
    category: "input",
    description: "Analog knob value from 0 to 1023.",
    defaultPins: { signal: "A0", power: "5V", ground: "GND" },
    pinLabels: { signal: "Analog pin", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "input", power: "power", ground: "ground" },
    ...wokwiVisual("wokwi-potentiometer"),
    wiring: [
      { label: "Signal", from: "middle pin", to: "{{pins.signal}}" },
      { label: "Power", from: "outer pin", to: "5V" },
      { label: "Ground", from: "outer pin", to: "GND" }
    ]
  }),
  c({
    id: "buzzer",
    name: "Buzzer",
    category: "output",
    description: "Piezo buzzer tone output.",
    defaultPins: { signal: 8, ground: "GND" },
    pinLabels: { signal: "Digital pin", ground: "GND" },
    boardPinDirections: { signal: "output", ground: "ground" },
    wiring: [
      { label: "Signal", from: "positive buzzer pin", to: "D{{pins.signal}}" },
      { label: "Ground", from: "negative buzzer pin", to: "GND" }
    ],
    runtime: {
      setup: ["pinMode({{pins.signal}}, OUTPUT);"]
    }
  }),
  c({
    id: "servo",
    name: "Servo",
    category: "motion",
    description: "Standard hobby servo angle control.",
    defaultPins: { signal: 9, power: "5V", ground: "GND" },
    pinLabels: { signal: "PWM pin", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "output", power: "power", ground: "ground" },
    wiring: [
      { label: "Signal", from: "orange/yellow wire", to: "D{{pins.signal}}" },
      { label: "Power", from: "red wire", to: "5V" },
      { label: "Ground", from: "brown/black wire", to: "GND" }
    ],
    ...wokwiVisual("wokwi-servo"),
    runtime: {
      includes: ["#include <Servo.h>"],
      globals: ["Servo {{id}};"],
      setup: ["{{id}}.attach({{pins.signal}});"],
      libraries: [{ name: "Servo", installName: "Servo", version: "1.3.0" }]
    }
  }),
  c({
    id: "dc-motor-driver",
    name: "DC Motor Driver",
    category: "motion",
    description: "Simple two-direction motor driver channel.",
    defaultPins: { in1: 5, in2: 6, enable: 3 },
    pinLabels: { in1: "IN1", in2: "IN2", enable: "PWM enable" },
    boardPinDirections: { in1: "output", in2: "output", enable: "output" },
    wiring: [
      { label: "IN1", from: "driver IN1", to: "D{{pins.in1}}" },
      { label: "IN2", from: "driver IN2", to: "D{{pins.in2}}" },
      { label: "Enable", from: "driver ENA", to: "D{{pins.enable}}" }
    ],
    runtime: {
      setup: ["pinMode({{pins.in1}}, OUTPUT);", "pinMode({{pins.in2}}, OUTPUT);", "pinMode({{pins.enable}}, OUTPUT);"]
    }
  }),
  c({
    id: "ultrasonic-hcsr04",
    name: "Ultrasonic HC-SR04",
    category: "sensor",
    description: "Distance sensor with trigger and echo pins.",
    defaultPins: { trigger: 6, echo: 7, power: "5V", ground: "GND" },
    pinLabels: { trigger: "Trigger", echo: "Echo", power: "5V", ground: "GND" },
    boardPinDirections: { trigger: "output", echo: "input", power: "power", ground: "ground" },
    wiring: [
      { label: "Trig", from: "TRIG", to: "D{{pins.trigger}}" },
      { label: "Echo", from: "ECHO", to: "D{{pins.echo}}" },
      { label: "Power", from: "VCC", to: "5V" },
      { label: "Ground", from: "GND", to: "GND" }
    ],
    ...wokwiVisual("wokwi-hc-sr04"),
    runtime: {
      setup: ["pinMode({{pins.trigger}}, OUTPUT);", "pinMode({{pins.echo}}, INPUT);"]
    }
  }),
  c({
    id: "dht11",
    name: "DHT11",
    category: "sensor",
    description: "Basic temperature and humidity sensor.",
    defaultPins: { signal: 4, type: "DHT11" },
    pinLabels: { signal: "Data", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "bidirectional", type: "configuration", power: "power", ground: "ground" },
    wiring: [
      { label: "Signal", from: "DATA", to: "D{{pins.signal}}" },
      { label: "Power", from: "VCC", to: "5V" },
      { label: "Ground", from: "GND", to: "GND" }
    ],
    ...wokwiVisual("wokwi-dht22", {
      approximationReason: "Wokwi Elements 1.9.2 has no DHT11 element, so the locally bundled DHT22 shape is used as a visual approximation only."
    }),
    runtime: {
      includes: ["#include <DHT.h>"],
      globals: ["DHT {{id}}({{pins.signal}}, {{pins.type}});"],
      setup: ["{{id}}.begin();"],
      libraries: [
        { name: "DHT sensor library", installName: "DHT sensor library", version: "1.4.7" },
        { name: "Adafruit Unified Sensor", installName: "Adafruit Unified Sensor", version: "1.1.15" }
      ]
    }
  }),
  c({
    id: "dht22",
    name: "DHT22",
    category: "sensor",
    description: "More accurate temperature and humidity sensor.",
    defaultPins: { signal: 4, type: "DHT22" },
    pinLabels: { signal: "Data", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "bidirectional", type: "configuration", power: "power", ground: "ground" },
    wiring: [
      { label: "Signal", from: "DATA", to: "D{{pins.signal}}" },
      { label: "Power", from: "VCC", to: "5V" },
      { label: "Ground", from: "GND", to: "GND" }
    ],
    ...wokwiVisual("wokwi-dht22"),
    runtime: {
      includes: ["#include <DHT.h>"],
      globals: ["DHT {{id}}({{pins.signal}}, {{pins.type}});"],
      setup: ["{{id}}.begin();"],
      libraries: [
        { name: "DHT sensor library", installName: "DHT sensor library", version: "1.4.7" },
        { name: "Adafruit Unified Sensor", installName: "Adafruit Unified Sensor", version: "1.1.15" }
      ]
    }
  }),
  c({
    id: "ldr",
    name: "Photoresistor",
    category: "sensor",
    description: "Analog light level sensor.",
    defaultPins: { signal: "A1", power: "5V", ground: "GND" },
    pinLabels: { signal: "Analog pin", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "input", power: "power", ground: "ground" },
    wiring: [
      { label: "Signal", from: "voltage divider middle", to: "{{pins.signal}}" },
      { label: "Power", from: "one side", to: "5V" },
      { label: "Ground", from: "resistor side", to: "GND" }
    ]
  }),
  c({
    id: "pir",
    name: "PIR Motion Sensor",
    category: "sensor",
    description: "Digital motion detection sensor.",
    defaultPins: { signal: 3 },
    pinLabels: { signal: "Digital pin", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "input", power: "power", ground: "ground" },
    wiring: [
      { label: "Signal", from: "OUT", to: "D{{pins.signal}}" },
      { label: "Power", from: "VCC", to: "5V" },
      { label: "Ground", from: "GND", to: "GND" }
    ],
    runtime: {
      setup: ["pinMode({{pins.signal}}, INPUT);"]
    }
  }),
  c({
    id: "joystick",
    name: "Analog Joystick",
    category: "input",
    description: "Two analog axes plus a button.",
    defaultPins: { x: "A2", y: "A3", button: 12 },
    pinLabels: { x: "X axis", y: "Y axis", button: "Button" },
    boardPinDirections: { x: "input", y: "input", button: "input-pullup" },
    wiring: [
      { label: "X", from: "VRx", to: "{{pins.x}}" },
      { label: "Y", from: "VRy", to: "{{pins.y}}" },
      { label: "Button", from: "SW", to: "D{{pins.button}}" }
    ],
    runtime: {
      setup: ["pinMode({{pins.button}}, INPUT_PULLUP);"]
    }
  }),
  c({
    id: "lcd-1602-i2c",
    name: "LCD 1602 I2C",
    category: "display",
    description: "Two-line character display over I2C.",
    defaultPins: { address: "0x27", columns: 16, rows: 2 },
    pinLabels: { address: "I2C address", sda: "SDA", scl: "SCL", power: "5V", ground: "GND" },
    boardPinDirections: {
      address: "configuration",
      columns: "configuration",
      rows: "configuration",
      sda: "bus",
      scl: "bus",
      power: "power",
      ground: "ground"
    },
    wiring: [
      { label: "SDA", from: "SDA", to: "board SDA" },
      { label: "SCL", from: "SCL", to: "board SCL" },
      { label: "Power", from: "VCC", to: "5V" },
      { label: "Ground", from: "GND", to: "GND" }
    ],
    ...wokwiVisual("wokwi-lcd1602", { properties: { pins: "i2c" } }),
    runtime: {
      includes: ["#include <Wire.h>", "#include <LiquidCrystal_I2C.h>"],
      globals: ["LiquidCrystal_I2C {{id}}({{pins.address}}, {{pins.columns}}, {{pins.rows}});"],
      setup: ["{{id}}.init();", "{{id}}.backlight();"],
      libraries: [{ name: "LiquidCrystal I2C", installName: "LiquidCrystal I2C", version: "1.1.2" }]
    }
  }),
  c({
    id: "oled-ssd1306",
    name: "OLED SSD1306",
    category: "display",
    description: "128x64 OLED display over I2C.",
    defaultPins: { address: "0x3C", width: 128, height: 64 },
    pinLabels: { address: "I2C address", sda: "SDA", scl: "SCL" },
    boardPinDirections: {
      address: "configuration",
      width: "configuration",
      height: "configuration",
      sda: "bus",
      scl: "bus",
      power: "power",
      ground: "ground"
    },
    wiring: [
      { label: "SDA", from: "SDA", to: "board SDA" },
      { label: "SCL", from: "SCL", to: "board SCL" },
      { label: "Power", from: "VCC", to: "5V" },
      { label: "Ground", from: "GND", to: "GND" }
    ],
    runtime: {
      includes: ["#include <Wire.h>", "#include <Adafruit_GFX.h>", "#include <Adafruit_SSD1306.h>"],
      globals: ["Adafruit_SSD1306 {{id}}({{pins.width}}, {{pins.height}}, &Wire, -1);"],
      setup: ["{{id}}.begin(SSD1306_SWITCHCAPVCC, {{pins.address}});", "{{id}}.clearDisplay();", "{{id}}.setTextColor(SSD1306_WHITE);"],
      libraries: [
        { name: "Adafruit GFX Library", installName: "Adafruit GFX Library" },
        { name: "Adafruit SSD1306", installName: "Adafruit SSD1306" }
      ]
    }
  }),
  c({
    id: "neopixel-strip",
    name: "NeoPixel Strip",
    category: "output",
    description: "WS2812/NeoPixel LEDs.",
    defaultPins: { signal: 5, count: 8 },
    pinLabels: { signal: "DIN", count: "LED count", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "output", count: "configuration", power: "power", ground: "ground" },
    wiring: [
      { label: "Data", from: "DIN", to: "D{{pins.signal}}" },
      { label: "Power", from: "5V", to: "external 5V" },
      { label: "Ground", from: "GND", to: "shared GND" }
    ],
    ...wokwiVisual("wokwi-neopixel-strip-composite", { renderer: "custom" }),
    runtime: {
      includes: ["#include <Adafruit_NeoPixel.h>"],
      globals: ["Adafruit_NeoPixel {{id}}({{pins.count}}, {{pins.signal}}, NEO_GRB + NEO_KHZ800);"],
      setup: ["{{id}}.begin();", "{{id}}.show();"],
      libraries: [{ name: "Adafruit NeoPixel", installName: "Adafruit NeoPixel", version: "1.15.5" }]
    }
  }),
  c({
    id: "relay",
    name: "Relay Module",
    category: "power",
    description: "Digital relay module output.",
    defaultPins: { signal: 7 },
    pinLabels: { signal: "Digital pin", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "output", power: "power", ground: "ground" },
    wiring: [
      { label: "Signal", from: "IN", to: "D{{pins.signal}}" },
      { label: "Power", from: "VCC", to: "5V" },
      { label: "Ground", from: "GND", to: "GND" }
    ],
    runtime: {
      setup: ["pinMode({{pins.signal}}, OUTPUT);"]
    }
  }),
  c({
    id: "ir-receiver",
    name: "IR Receiver",
    category: "communication",
    description: "Infrared remote receiver.",
    defaultPins: { signal: 11 },
    pinLabels: { signal: "Digital pin", power: "5V", ground: "GND" },
    boardPinDirections: { signal: "input", power: "power", ground: "ground" },
    wiring: [
      { label: "Signal", from: "OUT", to: "D{{pins.signal}}" },
      { label: "Power", from: "VCC", to: "5V" },
      { label: "Ground", from: "GND", to: "GND" }
    ],
    runtime: {
      includes: ["#include <IRremote.hpp>"],
      setup: ["IrReceiver.begin({{pins.signal}}, ENABLE_LED_FEEDBACK);"],
      libraries: [{ name: "IRremote", installName: "IRremote" }]
    }
  })
];

export const blocks: BlockDefinition[] = [
  { id: "digital-write", label: "set digital output", category: "output", kind: "digital-write", inputs: [], description: "Turn a digital output on or off." },
  { id: "digital-toggle", label: "toggle digital output", category: "output", kind: "digital-toggle", inputs: [], description: "Flip a pin between HIGH and LOW each time the block runs." },
  { id: "if-pin", label: "if digital input", category: "logic", kind: "if-pin", inputs: [], description: "Run steps only when the selected pin matches a value." },
  { id: "if-pin-else", label: "if/else digital input", category: "logic", kind: "if-pin-else", inputs: [], description: "Run one branch when a pin matches and the other branch otherwise." },
  { id: "repeat", label: "repeat block", category: "timing", kind: "repeat", inputs: [], description: "Run steps repeatedly a set number of times." },
  { id: "while-pin", label: "while pin is state", category: "logic", kind: "while-pin", inputs: [], description: "Loop while a selected pin stays high or low." },
  { id: "analog-write", label: "set PWM output", category: "output", kind: "analog-write", inputs: [], description: "Write a PWM value to a pin." },
  { id: "digital-read", label: "print digital pin", category: "input", kind: "read-digital-serial", inputs: [], description: "Read a digital pin and print the value." },
  { id: "analog-read", label: "print analog pin", category: "input", kind: "read-analog-serial", inputs: [], description: "Read an analog pin and print the value." },
  { id: "delay", label: "wait", category: "timing", kind: "delay", inputs: [], description: "Pause the program." },
  { id: "delay-microseconds", label: "wait microseconds", category: "timing", kind: "delay-microseconds", inputs: [], description: "Pause for a short microsecond interval." },
  { id: "serial-print", label: "print", category: "serial", kind: "serial-print", inputs: [], description: "Print to the serial monitor." },
  { id: "button-controls-led", label: "button controls LED", category: "logic", kind: "button-controls-led", inputs: [], description: "Use a button to switch an LED." },
  { id: "potentiometer-controls-servo", label: "knob controls servo", category: "motion", kind: "potentiometer-controls-servo", inputs: [], description: "Map a knob to a servo angle." },
  { id: "servo-write", label: "servo angle", category: "motion", kind: "servo-write", inputs: [], description: "Move a servo to an angle." },
  { id: "dc-motor-write", label: "DC motor speed", category: "motion", kind: "dc-motor-write", inputs: [], description: "Drive a motor forward, reverse, or stop with PWM speed." },
  { id: "joystick-serial", label: "print joystick", category: "input", kind: "joystick-serial", inputs: [], description: "Print joystick X, Y, and button readings." },
  { id: "rgb-write", label: "RGB color", category: "output", kind: "rgb-write", inputs: [], description: "Set an RGB LED color." },
  { id: "ultrasonic-serial", label: "print distance", category: "input", kind: "ultrasonic-serial", inputs: [], description: "Measure distance and print it." },
  { id: "dht-serial", label: "print temperature", category: "input", kind: "dht-serial", inputs: [], description: "Read temperature and humidity." },
  { id: "lcd-print", label: "LCD text", category: "display", kind: "lcd-print", inputs: [], description: "Write text to an LCD." },
  { id: "oled-print", label: "OLED text", category: "display", kind: "oled-print", inputs: [], description: "Write text to an OLED." },
  { id: "neopixel-fill", label: "NeoPixel color", category: "output", kind: "neopixel-fill", inputs: [], description: "Fill a NeoPixel strip." },
  { id: "tone", label: "play tone", category: "output", kind: "tone", inputs: [], description: "Play a buzzer tone." },
  { id: "tone-stop", label: "stop tone", category: "output", kind: "tone-stop", inputs: [], description: "Stop any active buzzer tone." },
  { id: "relay-write", label: "set relay", category: "output", kind: "relay-write", inputs: [], description: "Switch a relay module." },
  { id: "read-analog-serial", label: "print analog sensor", category: "input", kind: "read-analog-serial", inputs: [], description: "Read an analog component and print it." },
  { id: "read-digital-serial", label: "print digital sensor", category: "input", kind: "read-digital-serial", inputs: [], description: "Read a digital component and print it." },
  { id: "ir-read-serial", label: "print IR code", category: "communication", kind: "ir-read-serial", inputs: [], description: "Read IR remote codes." }
];

let instanceCounter = 0;

export function createComponentInstance(component: ComponentDefinition, label = component.name): ComponentInstance {
  instanceCounter += 1;
  return {
    id: `${component.id.replaceAll("-", "_")}_${instanceCounter}`,
    componentId: component.id,
    label,
    pins: { ...component.defaultPins }
  };
}

function instance(componentId: string, label?: string, pins?: PinMap): ComponentInstance {
  const definition = components.find((component) => component.id === componentId);
  if (!definition) {
    throw new Error(`Unknown component ${componentId}`);
  }
  const created = createComponentInstance(definition, label ?? definition.name);
  return { ...created, pins: { ...created.pins, ...pins } };
}

const blinkLed = {
  ...instance("led", "Built-in LED", { signal: 13 }),
  values: { builtIn: true }
};
const button = instance("button", "Start Button", { signal: 2 });
const servo = instance("servo", "Arm Servo", { signal: 9 });
const pot = {
  ...instance("potentiometer", "Control Knob", { signal: "A0" }),
  values: { resistanceOhms: 10_000 }
};
const ultrasonic = instance("ultrasonic-hcsr04", "Distance Sensor", { trigger: 6, echo: 7 });
const dht = {
  ...instance("dht22", "Weather Sensor", { signal: 4, type: "DHT22", power: "5V", ground: "GND" }),
  values: { temperatureC: 22, humidity: 45 }
};
const lcd = instance("lcd-1602-i2c", "Status LCD", {
  address: "0x27",
  columns: 16,
  rows: 2,
  sda: "A4",
  scl: "A5",
  power: "5V",
  ground: "GND"
});
const strip = instance("neopixel-strip", "Light Strip", { signal: 5, count: 8, power: "5V", ground: "GND" });
const buttonLed = instance("led", "Button LED", { signal: 8, ground: "GND" });
const buttonLedResistor = instance("resistor", "Button LED Resistor", { a: 8, b: "NC", resistance: 220 });
const externalLed = instance("led", "External LED", { signal: 8, ground: "GND" });
const externalLedResistor = instance("resistor", "LED Resistor", { a: 8, b: "NC", resistance: 220 });

const dividerUpper = instance("resistor", "Upper resistor", { a: "5V", b: "A0", resistance: 10_000 });
const dividerLower = instance("resistor", "Lower resistor", { a: "A0", b: "GND", resistance: 10_000 });
const toneBuzzer = instance("buzzer", "Piezo buzzer", { signal: 8, ground: "GND" });

function project(base: Omit<ProjectDocument, "schemaVersion" | "boardId"> & Partial<Pick<ProjectDocument, "boardId">>): ProjectDocument {
  return {
    schemaVersion: "2.0.0",
    boardId: base.boardId ?? "arduino-uno",
    ...base
  };
}

function goldenProject(document: ProjectDocument): ProjectDocument {
  return document;
}

export const starterProjects = {
  blink: goldenProject({
    schemaVersion: "2.0.0",
    boardId: "arduino-uno",
    name: "Blink",
    components: [blinkLed],
    program: [
      { kind: "digital-write", componentId: blinkLed.id, value: "HIGH" },
      { kind: "delay", ms: 1000 },
      { kind: "digital-write", componentId: blinkLed.id, value: "LOW" },
      { kind: "delay", ms: 1000 }
    ],
    nets: []
  }),
  externalLed: goldenProject({
    schemaVersion: "2.0.0",
    boardId: "arduino-uno",
    name: "External LED + Resistor",
    components: [externalLed, externalLedResistor],
    program: [
      { kind: "digital-write", componentId: externalLed.id, value: "HIGH" },
      { kind: "delay", ms: 500 },
      { kind: "digital-write", componentId: externalLed.id, value: "LOW" },
      { kind: "delay", ms: 500 }
    ],
    pinAssignments: [
      { id: "external-led-resistor-drive", componentId: externalLedResistor.id, pin: "a", boardPin: "8" },
      { id: "external-led-ground-return", componentId: externalLed.id, pin: "ground", boardPin: "GND" }
    ],
    connections: [
      { id: "external-led-resistor-drive", componentId: externalLedResistor.id, pin: "a", boardPin: "8" },
      { id: "external-led-ground-return", componentId: externalLed.id, pin: "ground", boardPin: "GND" }
    ],
    nets: [
      {
        id: "external-led-drive",
        label: "D8 through resistor",
        endpoints: [
          { id: "external-led-d8", kind: "board-pin", boardId: "arduino-uno", pin: "8" },
          { id: "external-led-r-a", kind: "component-pin", componentId: externalLedResistor.id, pin: "a" }
        ],
        wires: [
          {
            id: "external-led-wire-drive",
            fromEndpointId: "external-led-d8",
            toEndpointId: "external-led-r-a",
            color: "#ef4444",
            controlPoints: []
          }
        ]
      },
      {
        id: "external-led-series",
        label: "Resistor to LED anode",
        endpoints: [
          { id: "external-led-r-b", kind: "component-pin", componentId: externalLedResistor.id, pin: "b" },
          { id: "external-led-anode", kind: "component-pin", componentId: externalLed.id, pin: "signal" }
        ],
        wires: [
          {
            id: "external-led-wire-series",
            fromEndpointId: "external-led-r-b",
            toEndpointId: "external-led-anode",
            color: "#ef4444",
            controlPoints: []
          }
        ]
      },
      {
        id: "external-led-ground",
        label: "LED cathode to ground",
        endpoints: [
          { id: "external-led-cathode", kind: "component-pin", componentId: externalLed.id, pin: "ground" },
          { id: "external-led-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" }
        ],
        wires: [
          {
            id: "external-led-wire-ground",
            fromEndpointId: "external-led-cathode",
            toEndpointId: "external-led-gnd",
            color: "#111827",
            controlPoints: []
          }
        ]
      }
    ]
  }),
  buttonLed: goldenProject({
    schemaVersion: "2.0.0",
    boardId: "arduino-uno",
    name: "Button LED",
    components: [button, buttonLed, buttonLedResistor],
    program: [{ kind: "button-controls-led", buttonId: button.id, ledId: buttonLed.id }],
    pinAssignments: [
      { id: "button-signal", componentId: button.id, pin: "signal", boardPin: "2" },
      { id: "button-led-resistor-drive", componentId: buttonLedResistor.id, pin: "a", boardPin: "8" },
      { id: "button-ground", componentId: button.id, pin: "ground", boardPin: "GND" },
      { id: "button-led-ground", componentId: buttonLed.id, pin: "ground", boardPin: "GND" }
    ],
    connections: [
      { id: "button-signal", componentId: button.id, pin: "signal", boardPin: "2" },
      { id: "button-led-resistor-drive", componentId: buttonLedResistor.id, pin: "a", boardPin: "8" },
      { id: "button-ground", componentId: button.id, pin: "ground", boardPin: "GND" },
      { id: "button-led-ground", componentId: buttonLed.id, pin: "ground", boardPin: "GND" }
    ],
    nets: [
      {
        id: "button-input-net",
        label: "Button input D2",
        endpoints: [
          { id: "button-d2", kind: "board-pin", boardId: "arduino-uno", pin: "2" },
          { id: "button-signal-pin", kind: "component-pin", componentId: button.id, pin: "signal" }
        ],
        wires: [{ id: "button-input-wire", fromEndpointId: "button-d2", toEndpointId: "button-signal-pin", color: "#16a34a", controlPoints: [] }]
      },
      {
        id: "button-led-drive",
        label: "D8 through resistor",
        endpoints: [
          { id: "button-led-d8", kind: "board-pin", boardId: "arduino-uno", pin: "8" },
          { id: "button-led-r-a", kind: "component-pin", componentId: buttonLedResistor.id, pin: "a" }
        ],
        wires: [{ id: "button-led-drive-wire", fromEndpointId: "button-led-d8", toEndpointId: "button-led-r-a", color: "#ef4444", controlPoints: [] }]
      },
      {
        id: "button-led-series",
        label: "Resistor to LED anode",
        endpoints: [
          { id: "button-led-r-b", kind: "component-pin", componentId: buttonLedResistor.id, pin: "b" },
          { id: "button-led-anode", kind: "component-pin", componentId: buttonLed.id, pin: "signal" }
        ],
        wires: [{ id: "button-led-series-wire", fromEndpointId: "button-led-r-b", toEndpointId: "button-led-anode", color: "#ef4444", controlPoints: [] }]
      },
      {
        id: "button-ground-net",
        label: "Shared ground",
        endpoints: [
          { id: "button-gnd-board", kind: "board-pin", boardId: "arduino-uno", pin: "GND" },
          { id: "button-gnd-pin", kind: "component-pin", componentId: button.id, pin: "ground" },
          { id: "button-led-cathode", kind: "component-pin", componentId: buttonLed.id, pin: "ground" }
        ],
        wires: [
          { id: "button-ground-wire", fromEndpointId: "button-gnd-board", toEndpointId: "button-gnd-pin", color: "#111827", controlPoints: [] },
          { id: "button-led-ground-wire", fromEndpointId: "button-gnd-board", toEndpointId: "button-led-cathode", color: "#111827", controlPoints: [] }
        ]
      }
    ]
  }),
  servoKnob: goldenProject({
    schemaVersion: "2.0.0",
    boardId: "arduino-uno",
    name: "Servo Knob",
    components: [pot, servo],
    program: [{ kind: "potentiometer-controls-servo", potentiometerId: pot.id, servoId: servo.id }],
    pinAssignments: [
      { id: "servo-knob-wiper", componentId: pot.id, pin: "signal", boardPin: "A0" },
      { id: "servo-knob-signal", componentId: servo.id, pin: "signal", boardPin: "9" },
      { id: "servo-knob-pot-power", componentId: pot.id, pin: "power", boardPin: "5V" },
      { id: "servo-knob-servo-power", componentId: servo.id, pin: "power", boardPin: "5V" },
      { id: "servo-knob-pot-ground", componentId: pot.id, pin: "ground", boardPin: "GND" },
      { id: "servo-knob-servo-ground", componentId: servo.id, pin: "ground", boardPin: "GND" }
    ],
    connections: [
      { id: "servo-knob-wiper", componentId: pot.id, pin: "signal", boardPin: "A0" },
      { id: "servo-knob-signal", componentId: servo.id, pin: "signal", boardPin: "9" },
      { id: "servo-knob-pot-power", componentId: pot.id, pin: "power", boardPin: "5V" },
      { id: "servo-knob-servo-power", componentId: servo.id, pin: "power", boardPin: "5V" },
      { id: "servo-knob-pot-ground", componentId: pot.id, pin: "ground", boardPin: "GND" },
      { id: "servo-knob-servo-ground", componentId: servo.id, pin: "ground", boardPin: "GND" }
    ],
    nets: [
      {
        id: "servo-knob-wiper-net",
        label: "Potentiometer wiper A0",
        endpoints: [
          { id: "servo-knob-a0", kind: "board-pin", boardId: "arduino-uno", pin: "A0" },
          { id: "servo-knob-pot-signal", kind: "component-pin", componentId: pot.id, pin: "signal" }
        ],
        wires: [{ id: "servo-knob-wiper-wire", fromEndpointId: "servo-knob-a0", toEndpointId: "servo-knob-pot-signal", color: "#2563eb", controlPoints: [] }]
      },
      {
        id: "servo-knob-signal-net",
        label: "Servo signal D9",
        endpoints: [
          { id: "servo-knob-d9", kind: "board-pin", boardId: "arduino-uno", pin: "9" },
          { id: "servo-knob-servo-signal", kind: "component-pin", componentId: servo.id, pin: "signal" }
        ],
        wires: [{ id: "servo-knob-signal-wire", fromEndpointId: "servo-knob-d9", toEndpointId: "servo-knob-servo-signal", color: "#f59e0b", controlPoints: [] }]
      },
      {
        id: "servo-knob-power-net",
        label: "Shared 5V",
        endpoints: [
          { id: "servo-knob-5v", kind: "board-pin", boardId: "arduino-uno", pin: "5V" },
          { id: "servo-knob-pot-power", kind: "component-pin", componentId: pot.id, pin: "power" },
          { id: "servo-knob-servo-power", kind: "component-pin", componentId: servo.id, pin: "power" }
        ],
        wires: [
          { id: "servo-knob-pot-power-wire", fromEndpointId: "servo-knob-5v", toEndpointId: "servo-knob-pot-power", color: "#dc2626", controlPoints: [] },
          { id: "servo-knob-servo-power-wire", fromEndpointId: "servo-knob-5v", toEndpointId: "servo-knob-servo-power", color: "#dc2626", controlPoints: [] }
        ]
      },
      {
        id: "servo-knob-ground-net",
        label: "Shared ground",
        endpoints: [
          { id: "servo-knob-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" },
          { id: "servo-knob-pot-ground", kind: "component-pin", componentId: pot.id, pin: "ground" },
          { id: "servo-knob-servo-ground", kind: "component-pin", componentId: servo.id, pin: "ground" }
        ],
        wires: [
          { id: "servo-knob-pot-ground-wire", fromEndpointId: "servo-knob-gnd", toEndpointId: "servo-knob-pot-ground", color: "#111827", controlPoints: [] },
          { id: "servo-knob-servo-ground-wire", fromEndpointId: "servo-knob-gnd", toEndpointId: "servo-knob-servo-ground", color: "#111827", controlPoints: [] }
        ]
      }
    ]
  }),
  ultrasonicDistance: goldenProject({
    schemaVersion: "2.0.0",
    boardId: "arduino-uno",
    name: "Distance Meter",
    components: [ultrasonic],
    program: [{ kind: "ultrasonic-serial", componentId: ultrasonic.id, label: "distance_cm" }, { kind: "delay", ms: 250 }],
    pinAssignments: [
      { id: "ultrasonic-trigger", componentId: ultrasonic.id, pin: "trigger", boardPin: "6" },
      { id: "ultrasonic-echo", componentId: ultrasonic.id, pin: "echo", boardPin: "7" },
      { id: "ultrasonic-power", componentId: ultrasonic.id, pin: "power", boardPin: "5V" },
      { id: "ultrasonic-ground", componentId: ultrasonic.id, pin: "ground", boardPin: "GND" }
    ],
    connections: [
      { id: "ultrasonic-trigger", componentId: ultrasonic.id, pin: "trigger", boardPin: "6" },
      { id: "ultrasonic-echo", componentId: ultrasonic.id, pin: "echo", boardPin: "7" },
      { id: "ultrasonic-power", componentId: ultrasonic.id, pin: "power", boardPin: "5V" },
      { id: "ultrasonic-ground", componentId: ultrasonic.id, pin: "ground", boardPin: "GND" }
    ],
    nets: [
      {
        id: "ultrasonic-trigger-net",
        label: "HC-SR04 Trig D6",
        endpoints: [
          { id: "ultrasonic-d6", kind: "board-pin", boardId: "arduino-uno", pin: "6" },
          { id: "ultrasonic-trigger-pin", kind: "component-pin", componentId: ultrasonic.id, pin: "trigger" }
        ],
        wires: [{ id: "ultrasonic-trigger-wire", fromEndpointId: "ultrasonic-d6", toEndpointId: "ultrasonic-trigger-pin", color: "#16a34a", controlPoints: [] }]
      },
      {
        id: "ultrasonic-echo-net",
        label: "HC-SR04 Echo D7",
        endpoints: [
          { id: "ultrasonic-d7", kind: "board-pin", boardId: "arduino-uno", pin: "7" },
          { id: "ultrasonic-echo-pin", kind: "component-pin", componentId: ultrasonic.id, pin: "echo" }
        ],
        wires: [{ id: "ultrasonic-echo-wire", fromEndpointId: "ultrasonic-d7", toEndpointId: "ultrasonic-echo-pin", color: "#16a34a", controlPoints: [] }]
      },
      {
        id: "ultrasonic-power-net",
        label: "HC-SR04 5V",
        endpoints: [
          { id: "ultrasonic-5v", kind: "board-pin", boardId: "arduino-uno", pin: "5V" },
          { id: "ultrasonic-vcc", kind: "component-pin", componentId: ultrasonic.id, pin: "power" }
        ],
        wires: [{ id: "ultrasonic-power-wire", fromEndpointId: "ultrasonic-5v", toEndpointId: "ultrasonic-vcc", color: "#dc2626", controlPoints: [] }]
      },
      {
        id: "ultrasonic-ground-net",
        label: "HC-SR04 ground",
        endpoints: [
          { id: "ultrasonic-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" },
          { id: "ultrasonic-ground-pin", kind: "component-pin", componentId: ultrasonic.id, pin: "ground" }
        ],
        wires: [{ id: "ultrasonic-ground-wire", fromEndpointId: "ultrasonic-gnd", toEndpointId: "ultrasonic-ground-pin", color: "#111827", controlPoints: [] }]
      }
    ]
  }),
  dhtDisplay: project({
    name: "Weather LCD",
    components: [dht, lcd],
    program: [
      { kind: "dht-serial", componentId: dht.id },
      { kind: "lcd-print", componentId: lcd.id, text: "Temp + humidity", clear: true },
      { kind: "delay", ms: 1500 }
    ],
    pinAssignments: [
      { id: "weather-dht-signal", componentId: dht.id, pin: "signal", boardPin: "4" },
      { id: "weather-i2c-sda", componentId: lcd.id, pin: "sda", boardPin: "A4" },
      { id: "weather-i2c-scl", componentId: lcd.id, pin: "scl", boardPin: "A5" },
      { id: "weather-dht-power", componentId: dht.id, pin: "power", boardPin: "5V" },
      { id: "weather-lcd-power", componentId: lcd.id, pin: "power", boardPin: "5V" },
      { id: "weather-dht-ground", componentId: dht.id, pin: "ground", boardPin: "GND" },
      { id: "weather-lcd-ground", componentId: lcd.id, pin: "ground", boardPin: "GND" }
    ],
    connections: [
      { id: "weather-dht-signal", componentId: dht.id, pin: "signal", boardPin: "4" },
      { id: "weather-i2c-sda", componentId: lcd.id, pin: "sda", boardPin: "A4" },
      { id: "weather-i2c-scl", componentId: lcd.id, pin: "scl", boardPin: "A5" },
      { id: "weather-dht-power", componentId: dht.id, pin: "power", boardPin: "5V" },
      { id: "weather-lcd-power", componentId: lcd.id, pin: "power", boardPin: "5V" },
      { id: "weather-dht-ground", componentId: dht.id, pin: "ground", boardPin: "GND" },
      { id: "weather-lcd-ground", componentId: lcd.id, pin: "ground", boardPin: "GND" }
    ],
    nets: [
      {
        id: "weather-dht-signal-net",
        label: "DHT22 data D4",
        endpoints: [
          { id: "weather-d4", kind: "board-pin", boardId: "arduino-uno", pin: "4" },
          { id: "weather-dht-data", kind: "component-pin", componentId: dht.id, pin: "signal" }
        ],
        wires: [{ id: "weather-dht-signal-wire", fromEndpointId: "weather-d4", toEndpointId: "weather-dht-data", color: "#16a34a", controlPoints: [] }]
      },
      {
        id: "weather-i2c-sda-net",
        label: "I2C SDA A4",
        endpoints: [
          { id: "weather-a4", kind: "board-pin", boardId: "arduino-uno", pin: "A4" },
          { id: "weather-lcd-sda", kind: "component-pin", componentId: lcd.id, pin: "sda" }
        ],
        wires: [{ id: "weather-i2c-sda-wire", fromEndpointId: "weather-a4", toEndpointId: "weather-lcd-sda", color: "#2563eb", controlPoints: [] }]
      },
      {
        id: "weather-i2c-scl-net",
        label: "I2C SCL A5",
        endpoints: [
          { id: "weather-a5", kind: "board-pin", boardId: "arduino-uno", pin: "A5" },
          { id: "weather-lcd-scl", kind: "component-pin", componentId: lcd.id, pin: "scl" }
        ],
        wires: [{ id: "weather-i2c-scl-wire", fromEndpointId: "weather-a5", toEndpointId: "weather-lcd-scl", color: "#7c3aed", controlPoints: [] }]
      },
      {
        id: "weather-power-net",
        label: "Weather 5V",
        endpoints: [
          { id: "weather-5v", kind: "board-pin", boardId: "arduino-uno", pin: "5V" },
          { id: "weather-dht-vcc", kind: "component-pin", componentId: dht.id, pin: "power" },
          { id: "weather-lcd-vcc", kind: "component-pin", componentId: lcd.id, pin: "power" }
        ],
        wires: [
          { id: "weather-dht-power-wire", fromEndpointId: "weather-5v", toEndpointId: "weather-dht-vcc", color: "#dc2626", controlPoints: [] },
          { id: "weather-lcd-power-wire", fromEndpointId: "weather-5v", toEndpointId: "weather-lcd-vcc", color: "#dc2626", controlPoints: [] }
        ]
      },
      {
        id: "weather-ground-net",
        label: "Weather ground",
        endpoints: [
          { id: "weather-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" },
          { id: "weather-dht-gnd", kind: "component-pin", componentId: dht.id, pin: "ground" },
          { id: "weather-lcd-gnd", kind: "component-pin", componentId: lcd.id, pin: "ground" }
        ],
        wires: [
          { id: "weather-dht-ground-wire", fromEndpointId: "weather-gnd", toEndpointId: "weather-dht-gnd", color: "#111827", controlPoints: [] },
          { id: "weather-lcd-ground-wire", fromEndpointId: "weather-gnd", toEndpointId: "weather-lcd-gnd", color: "#111827", controlPoints: [] }
        ]
      }
    ]
  }),
  neopixelAnimation: project({
    name: "NeoPixel Glow",
    components: [strip],
    program: [
      { kind: "neopixel-fill", componentId: strip.id, red: 24, green: 160, blue: 120 },
      { kind: "delay", ms: 500 },
      { kind: "neopixel-fill", componentId: strip.id, red: 255, green: 80, blue: 64 },
      { kind: "delay", ms: 500 }
    ],
    pinAssignments: [
      { id: "neopixel-data", componentId: strip.id, pin: "signal", boardPin: "5" },
      { id: "neopixel-power", componentId: strip.id, pin: "power", boardPin: "5V" },
      { id: "neopixel-ground", componentId: strip.id, pin: "ground", boardPin: "GND" }
    ],
    connections: [
      { id: "neopixel-data", componentId: strip.id, pin: "signal", boardPin: "5" },
      { id: "neopixel-power", componentId: strip.id, pin: "power", boardPin: "5V" },
      { id: "neopixel-ground", componentId: strip.id, pin: "ground", boardPin: "GND" }
    ],
    nets: [
      {
        id: "neopixel-data-net",
        label: "NeoPixel data D5",
        endpoints: [
          { id: "neopixel-d5", kind: "board-pin", boardId: "arduino-uno", pin: "5" },
          { id: "neopixel-din", kind: "component-pin", componentId: strip.id, pin: "signal" }
        ],
        wires: [{ id: "neopixel-data-wire", fromEndpointId: "neopixel-d5", toEndpointId: "neopixel-din", color: "#16a34a", controlPoints: [] }]
      },
      {
        id: "neopixel-power-net",
        label: "NeoPixel 5V",
        endpoints: [
          { id: "neopixel-5v", kind: "board-pin", boardId: "arduino-uno", pin: "5V" },
          { id: "neopixel-vcc", kind: "component-pin", componentId: strip.id, pin: "power" }
        ],
        wires: [{ id: "neopixel-power-wire", fromEndpointId: "neopixel-5v", toEndpointId: "neopixel-vcc", color: "#dc2626", controlPoints: [] }]
      },
      {
        id: "neopixel-ground-net",
        label: "NeoPixel ground",
        endpoints: [
          { id: "neopixel-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" },
          { id: "neopixel-vss", kind: "component-pin", componentId: strip.id, pin: "ground" }
        ],
        wires: [{ id: "neopixel-ground-wire", fromEndpointId: "neopixel-gnd", toEndpointId: "neopixel-vss", color: "#111827", controlPoints: [] }]
      }
    ]
  }),
  serialEcho: project({
    name: "Serial Echo",
    lessonId: "lesson-serial-echo",
    components: [],
    program: [{ kind: "serial-echo" }],
    nets: []
  }),
  voltageDivider: project({
    name: "Voltage Divider",
    lessonId: "lesson-voltage-divider",
    components: [dividerUpper, dividerLower],
    program: [{ kind: "read-analog-serial", pin: "A0", label: "Divider" }, { kind: "delay", ms: 100 }],
    nets: [
      {
        id: "divider-supply",
        label: "5 V supply",
        endpoints: [
          { id: "divider-5v", kind: "board-pin", boardId: "arduino-uno", pin: "5V" },
          { id: "divider-upper-in", kind: "component-pin", componentId: dividerUpper.id, pin: "a" }
        ],
        wires: [{ id: "divider-supply-wire", fromEndpointId: "divider-5v", toEndpointId: "divider-upper-in", color: "#dc2626", controlPoints: [] }]
      },
      {
        id: "divider-junction",
        label: "Divider junction at A0",
        endpoints: [
          { id: "divider-a0", kind: "board-pin", boardId: "arduino-uno", pin: "A0" },
          { id: "divider-upper-out", kind: "component-pin", componentId: dividerUpper.id, pin: "b" },
          { id: "divider-lower-in", kind: "component-pin", componentId: dividerLower.id, pin: "a" }
        ],
        wires: [
          { id: "divider-analog-wire", fromEndpointId: "divider-a0", toEndpointId: "divider-upper-out", color: "#16a34a", controlPoints: [] },
          { id: "divider-link-wire", fromEndpointId: "divider-upper-out", toEndpointId: "divider-lower-in", color: "#16a34a", controlPoints: [] }
        ]
      },
      {
        id: "divider-return",
        label: "Ground",
        endpoints: [
          { id: "divider-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" },
          { id: "divider-lower-out", kind: "component-pin", componentId: dividerLower.id, pin: "b" }
        ],
        wires: [{ id: "divider-return-wire", fromEndpointId: "divider-lower-out", toEndpointId: "divider-gnd", color: "#111827", controlPoints: [] }]
      }
    ]
  }),
  toneTiming: project({
    name: "Tone Timing",
    lessonId: "lesson-tone-timing",
    components: [toneBuzzer],
    program: [
      { kind: "tone", componentId: toneBuzzer.id, frequency: 440, duration: 500 },
      { kind: "delay", ms: 750 },
      { kind: "tone", componentId: toneBuzzer.id, frequency: 880, duration: 500 },
      { kind: "delay", ms: 750 }
    ],
    nets: [
      {
        id: "tone-signal",
        label: "Buzzer signal on D8",
        endpoints: [
          { id: "tone-d8", kind: "board-pin", boardId: "arduino-uno", pin: "8" },
          { id: "tone-buzzer-signal", kind: "component-pin", componentId: toneBuzzer.id, pin: "signal" }
        ],
        wires: [{ id: "tone-signal-wire", fromEndpointId: "tone-d8", toEndpointId: "tone-buzzer-signal", color: "#16a34a", controlPoints: [] }]
      },
      {
        id: "tone-ground",
        label: "Buzzer ground",
        endpoints: [
          { id: "tone-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" },
          { id: "tone-buzzer-ground", kind: "component-pin", componentId: toneBuzzer.id, pin: "ground" }
        ],
        wires: [{ id: "tone-ground-wire", fromEndpointId: "tone-gnd", toEndpointId: "tone-buzzer-ground", color: "#111827", controlPoints: [] }]
      }
    ]
  }),
  pwmDuty: project({
    name: "PWM Duty Cycle",
    components: [],
    program: [
      { kind: "analog-write", pin: 9, value: 128 },
      { kind: "analog-write", pin: 10, value: 64 }
    ],
    nets: []
  })
} satisfies Record<string, ProjectDocument>;

export const goldenProjects = [
  { id: "blink", title: "Built-in Blink", project: starterProjects.blink },
  { id: "external-led", title: "External LED + resistor", project: starterProjects.externalLed },
  { id: "button-led", title: "Pushbutton controls LED", project: starterProjects.buttonLed },
  { id: "potentiometer-servo", title: "Potentiometer controls servo", project: starterProjects.servoKnob },
  { id: "hc-sr04-serial", title: "HC-SR04 serial distance", project: starterProjects.ultrasonicDistance },
  { id: "weather-lcd", title: "DHT22 weather LCD", project: starterProjects.dhtDisplay },
  { id: "neopixel-glow", title: "NeoPixel glow", project: starterProjects.neopixelAnimation }
] as const;

export const lessons: LessonDefinition[] = [
  {
    id: "lesson-blink",
    title: "First Blink",
    level: "icon",
    goal: "Make the virtual built-in LED turn on and off with timed waits.",
    minutes: 15,
    concepts: ["digital output", "loop timing", "simulated time"],
    materials: ["Arduino Blocks Lab", "Optional hardware: Arduino Uno and USB cable"],
    steps: [
      {
        title: "Pick the board",
        detail: "Open the Blink starter in Build. It uses the Uno's built-in LED on D13. To edit a Wait with the keyboard, use Skip to block editor, press Down to reach the Wait, then Right and Enter to open its number.",
        action: "build",
        checklist: ["Find the LED on and off blocks.", "Find the two 1000 ms Wait blocks."]
      },
      {
        title: "Watch Blink in Quick Preview",
        detail: "In Test, use Quick Preview to watch the virtual LED. This activity needs only the app.",
        action: "quick-preview",
        checklist: [
          "Select Run and watch the built-in LED on the virtual board.",
          "Check that it turns on, then off, then on again.",
          "Pause, return to Build, and change the waits to 500 ms. Run again and compare the pace."
        ]
      },
      {
        title: "Read the generated C++",
        detail: "Open Arduino C++ in Build or use More → Generated code. Find the two digitalWrite calls and check that both delay calls now use 500 milliseconds.",
        action: "code"
      },
      {
        title: "Save and reopen your work",
        detail: "Use Project tools to save and reopen the edited project. Use More → Download sketch to save a copy of the generated .ino.",
        action: "reflect",
        checklist: ["The reopened project shows your edited Wait blocks.", "The .ino contains the same delay values."]
      },
      {
        title: "Measure D13 with compiled firmware",
        detail: "For an optional timing experiment, switch Test to Compiled firmware and prepare the current sketch with the local Uno compiler or its cached firmware. Select D13 in Pin timing.",
        action: "pin-timing",
        checklist: [
          "Select Rising edge and use Run to edge twice to capture two rising edges and the LOW transition between them.",
          "Measure a full cycle from one rising edge to the next. With two 500 ms waits, expect about 500 ms per level and a 1 Hz cycle."
        ]
      },
      {
        title: "Try a physical Uno if available",
        detail: "Use Upload to check the board and USB port before transferring the sketch. Observe the built-in LED on the Uno.",
        action: "upload"
      }
    ],
    success: ["The virtual built-in LED turns on and off repeatedly.", "The student can edit the timing, reopen their project, and find the same values in the exported sketch."],
    teacherNotes: [
      "Quick Preview is available without a board or a compiler. Students can complete First Blink after they explain the two waits and reopen the saved project.",
      "The 1000 ms waits in the starter make a full ON–OFF cycle of about two seconds. The 500 ms edit makes a full cycle of about one second.",
      "For the optional compiled experiment on Macs without access to the local helper, prepare the exact version of the sketch ahead of time so its cached firmware can be restored."
    ],
    starterProject: starterProjects.blink
  },
  {
    id: "lesson-external-led",
    title: "External LED",
    level: "icon",
    goal: "Build a safe external LED circuit with a current-limiting resistor.",
    minutes: 20,
    concepts: ["polarity", "current limiting", "series circuit", "digital output"],
    materials: ["Arduino board", "LED", "220 ohm resistor", "breadboard", "jumper wires"],
    steps: [
      {
        title: "Place the parts",
        detail: "Put the resistor in series between D8 and the LED anode, then connect the LED cathode to ground.",
        action: "wire",
        checklist: ["D8 reaches one resistor lead", "The other resistor lead reaches the LED anode", "The LED cathode reaches GND"]
      },
      {
        title: "Check polarity and resistance",
        detail: "The long LED leg is the anode. A 220 to 1000 ohm resistor protects a typical indicator LED in this teaching circuit.",
        action: "wire",
        checklist: ["LED direction matches the guide", "Resistance is between 220 and 1000 ohms", "No direct 5V-to-GND wire exists"]
      },
      {
        title: "Compare D8 and the external LED",
        detail: "Run Quick Preview and watch the D8 signal and External LEDs readout in Test.",
        action: "quick-preview",
        checklist: [
          "Compare the D8 signal with the LED state. A complete circuit should turn on when D8 is HIGH.",
          "Compare the estimated current with 220 Ω and 1000 Ω in series. Pause while the LED is on to read each estimate.",
          "In the circuit diagram, remove the wire from the LED cathode to GND and select Run again. D8 still changes, but the LED stays off.",
          "Reconnect the cathode to GND, select Run, and verify that the LED blinks again."
        ]
      }
    ],
    success: ["The LED blinks through a series resistor.", "The student can identify the anode, cathode, and current-limiting resistor."],
    teacherNotes: ["The estimate uses Ohm’s law for a single series loop. It assumes an ideal Uno output and a fixed 2 V LED drop."],
    starterProject: starterProjects.externalLed
  },
  {
    id: "lesson-button-led",
    title: "Button Switch",
    level: "word",
    goal: "Trace how a button input changes an LED output.",
    minutes: 25,
    concepts: ["digital input", "internal pull-up", "active-low button", "conditional behavior", "signal timing"],
    materials: ["Arduino Blocks Lab with a local Uno compiler or cached firmware", "Optional hardware: Arduino Uno, LED, pushbutton, resistor, breadboard, and jumper wires"],
    steps: [
      {
        title: "Inspect the wiring",
        detail: "Follow the starter diagram from the button on D2 to ground and from D8 through the resistor and LED to ground.",
        action: "wire",
        checklist: ["Point to the input on D2 and the output on D8.", "Find the LED's current-limiting resistor."]
      },
      {
        title: "Predict the LED state",
        detail: "Read the generated C++. The internal pull-up makes a released button read HIGH. Pressing the button connects D2 to ground, so it reads LOW.",
        action: "code",
        checklist: ["Predict whether D8 will be HIGH or LOW when D2 reads LOW."]
      },
      {
        title: "Compare the button and LED",
        detail: "In Test, select Compiled firmware. Compile the sketch if the app has no cached firmware. In Pin timing, select D2 and compare with D8.",
        action: "pin-timing",
        checklist: [
          "Choose a 250 ms Press duration for Start Button and select Queue press. Run until the LED turns on and off, then pause.",
          "Place Marker A on a D2 transition and Marker B on the following D8 transition.",
          "Record the delay in simulated microseconds or CPU cycles. Zoom to markers to see the two edges.",
          "Open Response delay and choose D2 falling and D8 rising. Queue more presses to compare the shortest and longest delays, then export the matched pairs as a CSV.",
          "Set Trigger pin to D8 and Stop on to Rising edge. Queue a press and select Run to edge. The run pauses on D8 while both signals stay in view.",
          "Explain why D2 goes LOW when pressed and why D8 goes HIGH in response.",
          "Disconnect only Start Button’s GND wire in the virtual circuit and run again. Check that D2 stays HIGH and the LED stays off. Reconnect GND to restore the button.",
          "Repeat with Start Button’s D2 signal wire. Check that the same sketch still reads D2. Reconnect the signal wire and queue another press."
        ]
      },
      {
        title: "Try a physical Uno if available",
        detail: "Use Upload to check the board, USB port, and wiring before transferring the sketch. Press and release the physical button and compare the LED behavior with the simulation.",
        action: "upload"
      }
    ],
    success: ["The simulated LED lights while the button is pressed.", "Students can identify the input and output transitions and measure the time between them."],
    teacherNotes: [
      "For a class without boards, stop after the timing exercise. You can mark the lesson complete from the simulator observations.",
      "If the local helper will be unavailable during class, compile the unchanged starter on each Mac ahead of time so the app can restore its cached firmware.",
      "Timing measurements use the simulated AVR clock. Keyboard and mouse timing will change when an input arrives in the run."
    ],
    starterProject: starterProjects.buttonLed
  },
  {
    id: "lesson-servo-knob",
    title: "Servo Knob",
    level: "word",
    goal: "Compare a knob's analog input with the command the sketch sends to a servo.",
    minutes: 25,
    concepts: ["analog input", "mapping values", "servo control", "simulated time"],
    materials: ["Arduino Blocks Lab with the pinned Servo library or cached firmware", "Optional hardware: Arduino Uno, potentiometer, small servo, breadboard, and jumper wires"],
    steps: [
      {
        title: "Trace the knob and servo wires",
        detail: "In Circuit, find the knob signal on A0 and the servo signal on D9. Both parts share ground with the Uno.",
        action: "wire"
      },
      {
        title: "Compare ADC, angle, and pulse width",
        detail: "In Test, prepare Compiled firmware and select Run. Use the Control Knob slider and the Servo commands readout.",
        action: "compiled-preview",
        checklist: [
          "Compare the approximate command angles at ADC settings 0, 512, and 1023. Expect about 0°, 90°, and 180°.",
          "In ADC readings, compare the value the sketch sampled on A0 with the modeled input voltage and the 5 V reference.",
          "Open the ADC change log after moving the knob. Export the CSV to compare the times and values of the changes.",
          "Compare the pulse widths. The larger command angles should have longer HIGH pulses.",
          "Reset and check that the readout waits for a new pulse.",
          "Disconnect only the knob’s virtual GND wire and run again. Compare the fixed ADC reading with the servo command. Reconnect the wire and turn the knob again.",
          "Disconnect the knob’s A0 signal wire. The sketch still reads A0, but the knob no longer drives it. The simulator uses zero for this undriven input. A real floating input can vary. Reconnect A0 to restore the slider.",
          "Disconnect only the servo’s signal wire. In Pin Timing, use Run to edge on D9. The Uno sends a pulse while the servo shows Signal disconnected. Reconnect the wire and check the servo command again."
        ]
      },
      {
        title: "Measure when the sketch reads the knob",
        detail: "With the starter wiring connected, use Compiled firmware to change A0 at a known time. Compare the input change, the ADC conversion, and the servo command.",
        action: "compiled-preview",
        checklist: [
          "Select Reset and move the Control Knob slider to 0 while the simulator is paused.",
          "Open Schedule A0 change. Set Target to 1023 and Delay to 250 ms, then select Queue change. Confirm the queued time is 250 ms.",
          "Set Step interval to 100 ms. Select Step twice. At 200 ms, check that the ADC reads 0 and the servo command is about 0°.",
          "Select Step once more. At 300 ms, check that the ADC reads 1023 and the servo command is about 180° with a pulse near 2,400 µs.",
          "In ADC readings, open the change log and export the CSV. Find the first A0 row with adc_value 1023 and subtract 250,000 from its time_us to find the wait in microseconds.",
          "In Servo commands, record Angle changed at or export the servo command log to get time_us directly. Subtract the ADC conversion time to find the wait until the end of the first pulse with the new angle. Use the same units for both times."
        ]
      },
      {
        title: "Read the mapping",
        detail: "In Arduino C++, find analogRead, map, and the Servo write call. Explain how a reading from 0 to 1023 becomes an angle from 0 to 180.",
        action: "code"
      },
      {
        title: "Try a physical Uno if available",
        detail: "Check the wiring and power needs of the servo before uploading. Turn the knob slowly and compare the movement with the simulated command.",
        action: "upload"
      }
    ],
    success: [
      "The simulated command angle rises as the knob value increases.",
      "Students can relate a longer pulse to a larger servo command.",
      "Students can use the ADC change log CSV to measure the time from the scheduled knob change to the first completed conversion of the new value."
    ],
    teacherNotes: [
      "For a class without boards, collect the ADC CSV and the servo readings at 200 ms and 300 ms. With the unchanged starter, expect the first ADC reading of 1023 about 215 µs after the scheduled change.",
      "To pause at the conversion, repeat the setup from Reset. After queuing the change, open ADC breakpoint, select A0 and enter 1023, and select Run to ADC value. Then step forward to see the new servo command.",
      "The simulator decodes the servo command. Physical position and load require a servo. Compile the starter ahead of time to make the cached activity available without the local compiler."
    ],
    starterProject: starterProjects.servoKnob
  },
  {
    id: "lesson-distance",
    title: "Distance Meter",
    level: "word",
    goal: "Compare ultrasonic distance readings and see what the sketch reports when there is no echo.",
    minutes: 25,
    concepts: ["sensor timing", "serial output", "measurement timeouts"],
    materials: ["Arduino Blocks Lab with a local Uno compiler or cached starter firmware", "Optional hardware: Arduino Uno, HC-SR04, breadboard, and jumper wires"],
    steps: [
      {
        title: "Trace the sensor wires",
        detail: "Find the trigger on D6 and the echo on D7. Check the 5V and ground connections.",
        action: "wire"
      },
      {
        title: "Measure a target and try no echo",
        detail: "In Test, prepare the starter in Compiled firmware, then select Run. Find Sketch Serial and the Distance Sensor controls.",
        action: "compiled-preview",
        checklist: [
          "Set Target distance to 20 cm, then 200 cm. Compare the two reported distances.",
          "In Ultrasonic timing, compare the modeled Echo width at the two targets. A farther target produces a longer pulse. Compare the model with the sketch’s serial reading.",
          "Turn on Simulate no echo. Look for distance_cm: no echo in Sketch Serial.",
          "Turn off Simulate no echo. Verify that distance readings return at your last target setting.",
          "Pause, select Skip next echo, and run again. In Sketch Serial, find a single no echo line followed by a distance reading at the same target.",
          "Repeat the skip using Serial breakpoint in Sketch Serial. Enter no echo in Line contains and select Run to serial text. Inspect the sensor at the stop, then resume to see recovery.",
          "Disconnect only the virtual Distance Sensor GND wire and run again. Compare the timeout with Simulate no echo. Reconnect GND to restore the target control and readings.",
          "Disconnect Trigger or Echo and use Pin timing to look for the D6 pulse. The sketch still sends it and reports no echo until the signal wire is reconnected."
        ]
      },
      {
        title: "Read the measurement code",
        detail: "Find pulseIn in the generated Arduino C++. Explain why the sketch waits for a limited time and reports no echo when the call returns zero.",
        action: "code"
      },
      {
        title: "Try a physical Uno if available",
        detail: "Confirm the wiring before uploading. Use the 9600 baud monitor to compare a flat target at two distances.",
        action: "upload"
      }
    ],
    success: ["Changing the virtual target changes the serial reading.", "Students can distinguish an echo timeout from a measured distance."],
    teacherNotes: ["No board is needed for the simulator exercise. Compile the unchanged starter ahead of time if students will use cached firmware."],
    starterProject: starterProjects.ultrasonicDistance
  },
  {
    id: "lesson-weather",
    title: "Weather Readout",
    level: "text",
    goal: "Change a virtual DHT22 reading and compare the sketch's serial output with its LCD message.",
    minutes: 25,
    concepts: ["DHT22", "I2C display", "serial output", "Arduino libraries"],
    materials: ["Arduino Blocks Lab with the prepared Uno libraries or cached starter firmware", "Optional hardware: Arduino Uno, DHT22, I2C LCD, breadboard, and jumper wires"],
    steps: [
      {
        title: "Trace the signals",
        detail: "In Circuit, find the DHT22 data line on D4 and the LCD's I2C lines on A4 and A5. Both parts use the Uno's 5V and ground.",
        action: "wire"
      },
      {
        title: "Compare the sensor and display",
        detail: "In Test, use Compiled firmware. The local Mac classroom kit includes the required libraries. Compile the starter if there is no cached firmware, then select Run.",
        action: "compiled-preview",
        checklist: [
          "In Sketch Serial, find 22 °C and 45% humidity. In LCD output, check that Status LCD shows Temp + humidity.",
          "Raise Temperature and Humidity by one step each. Wait for the next serial reading to show 23 °C and 46% humidity.",
          "In DHT response, compare the five frame bytes before and after changing the controls. Add the first four bytes and keep the lowest eight bits to check the final byte.",
          "Pause and select Corrupt next checksum. Use Serial breakpoint to stop on nan. Compare the checksum mismatch with the sketch output, then resume and wait for a valid reading.",
          "Explain why the numbers change in Sketch Serial while the LCD keeps its message. Use Download serial log to keep your readings.",
          "Disconnect only the virtual Weather Sensor GND wire and run again. The sketch prints nan for the missing readings. Reconnect GND and check that numeric readings return.",
          "Disconnect only the Status LCD’s virtual 5V wire and run again. Compare the blank display with the continuing sensor readings. Reconnect the wire and check that the display comes back.",
          "In I²C bus, compare the reply at address 0x27 with the LCD connected and disconnected. An ACK means a device answered. Export the capture to compare the address attempts.",
          "With the wiring connected, pause and set Virtual LCD address to 0x3F. Run again and look for a NACK at 0x27. Reset to restore the project address, then run to see the display return.",
          "Disconnect only the Weather Sensor’s data wire. The readings become nan while the LCD keeps its message. Reconnect Data to D4 to restore the readings."
        ]
      },
      {
        title: "Read the generated C++",
        detail: "Find the DHT reading, the Serial.print calls, and the text passed to lcd.print. Identify which output receives the measurements.",
        action: "code"
      },
      {
        title: "Try a physical Uno if available",
        detail: "Check the DHT and LCD wiring before uploading. Confirm that the display address matches the project and compare the board's readings with the simulated output.",
        action: "upload"
      }
    ],
    success: ["The virtual DHT22 controls change the sketch's temperature and humidity output.", "Students can explain the difference between the serial readings and the LCD message."],
    teacherNotes: [
      "The simulator activity needs no board. If the local compiler will be unavailable, compile the unchanged starter once on each Mac before class to cache its firmware.",
      "The DHT sketch updates periodically. Allow the simulation to run after changing a control."
    ],
    starterProject: starterProjects.dhtDisplay
  },
  {
    id: "lesson-neopixel",
    title: "NeoPixel Colors",
    level: "text",
    goal: "Compare two RGB frames the sketch sends to an eight-pixel strip.",
    minutes: 25,
    concepts: ["RGB color", "addressable LEDs", "timed data"],
    materials: ["Arduino Blocks Lab with the pinned Adafruit NeoPixel library or cached firmware", "Optional hardware: Arduino Uno, 8-pixel NeoPixel strip, jumper wires, and USB cable"],
    steps: [
      {
        title: "Trace the strip connections",
        detail: "In Circuit, follow the strip arrow from DIN toward the pixels. Find DIN on D5, 5V and ground.",
        action: "wire"
      },
      {
        title: "Read two decoded color frames",
        detail: "In Test, prepare Compiled firmware and select Run. Check the NeoPixel frames readout to see what the sketch sent to each pixel.",
        action: "compiled-preview",
        checklist: [
          "Pause on a frame and note its color code. All eight pixels should show the same code.",
          "Run again and pause on the other frame. Look for #18A078 and #FF5040 in the two frames.",
          "Reset and check that the readout waits for a complete frame again.",
          "Disconnect only the strip’s virtual 5V wire. In Pin timing, check that D5 still carries pulses while the strip stays dark. Reconnect 5V to restore the colors.",
          "Disconnect only DIN and repeat the test. D5 keeps transmitting, and the strip cannot receive the frame until DIN is reconnected."
        ]
      },
      {
        title: "Match colors to the code",
        detail: "In Arduino C++, find the RGB values and the code that writes each frame. Explain how the waits change the pace.",
        action: "code"
      },
      {
        title: "Try a physical Uno if available",
        detail: "Check DIN direction, power and the shared ground before uploading. Compare the strip's colors with the simulated frames.",
        action: "upload"
      }
    ],
    success: ["Students identify both decoded color codes.", "Students can explain why all eight pixels change together in this sketch."],
    teacherNotes: ["The activity can use cached firmware if the local compiler is unavailable. Larger or brighter physical strips may need a separately rated supply and shared ground."],
    starterProject: starterProjects.neopixelAnimation
  },
  {
    id: "lesson-pwm-duty",
    title: "PWM Duty Cycle",
    level: "word",
    goal: "Compare how long two Uno PWM outputs stay HIGH, then change a block to make them match.",
    minutes: 15,
    concepts: ["PWM", "duty cycle", "frequency"],
    materials: ["Arduino Blocks Lab with a local Uno compiler or cached starter firmware"],
    steps: [
      {
        title: "Predict the two outputs",
        detail: "In Build, find the PWM blocks for pins 9 and 10. A larger value makes the pin stay HIGH for more of each cycle. Predict which pin has the longer HIGH pulse.",
        action: "build",
        checklist: ["Find the value 128 on pin 9 and the value 64 on pin 10."]
      },
      {
        title: "Measure D9 and D10",
        detail: "In Test, use Compiled firmware and prepare the starter if needed. The virtual Uno generates both signals without any parts or wires.",
        action: "pin-timing",
        checklist: [
          "Run briefly, then pause. In Pin timing, select D9 and compare with D10.",
          "Use Earlier edges to move back one page, or Oldest edges to jump to the first retained transitions. Choose Latest edges to return to the end.",
          "Read the duty cycle for both pins in the Pin measurements table.",
          "Expect about 50% on D9 and 25% on D10. Compare the frequencies. Both should be about 490 Hz.",
          "Open Cycle statistics and compare the period ranges. Both pins should repeat about every 2.04 ms after the first cycle.",
          "While paused, select a 100 µs Step interval and choose Step to inspect the waveform in smaller increments."
        ]
      },
      {
        title: "Make the outputs match",
        detail: "If the local Uno compiler is available, return to Build and change pin 10's PWM value from 64 to 128. In Test, compile the edited sketch, run, and pause.",
        action: "reflect",
        checklist: ["Select D10. Its duty cycle should now be about 50%, with the frequency still about 490 Hz."]
      }
    ],
    success: ["Students can explain why D9 stays HIGH longer even though both pins have the same frequency.", "With the local compiler available, students can edit D10 to match D9 and confirm the result."],
    teacherNotes: [
      "Prepare the unedited starter in advance on each Mac when the local compiler will be unavailable. Comparing the two starter outputs works with cached firmware. Preparing an edited sketch needs the local compiler or that exact sketch's cached firmware.",
      "Pin timing measures simulated digital levels. For this Uno timer, the starter can read 50.2% on D9 and 25.1% on D10."
    ],
    starterProject: starterProjects.pwmDuty
  },
  {
    id: "lesson-serial-echo",
    title: "Serial Echo",
    level: "word",
    goal: "Send a message to the virtual Uno and see when its reply becomes a line.",
    minutes: 10,
    concepts: ["serial input", "serial output", "line endings", "simulated time"],
    materials: ["Arduino Blocks Lab with a local Uno compiler or cached firmware"],
    steps: [
      {
        title: "Find the echo block",
        detail: "In Build, find Echo incoming serial. The sketch sends each received byte back to the sender.",
        action: "build"
      },
      {
        title: "Send a line to the virtual Uno",
        detail: "Choose Compiled firmware in Test and compile if needed. This exercise uses the virtual board and needs no wires.",
        action: "compiled-preview",
        checklist: [
          "Choose Step once to start serial. In Sketch Serial, open Send to sketch.",
          "Keep Newline (LF), enter ping, and press Enter. With the simulation paused, the message stays queued.",
          "Choose Run. Check that the Uno received five bytes, including the newline, and the sketch echoed ping.",
          "With the simulation running, select None as the line ending and send one. Look for one under Unfinished line. Select Newline (LF) and send two. The log shows onetwo as one completed line."
        ]
      },
      {
        title: "Read or save the sketch",
        detail: "Open Arduino C++ and find Serial.read and Serial.write. Download the sketch if you want a copy.",
        action: "code"
      }
    ],
    success: ["Students can send a message and find the separate receipt and reply.", "Students can explain why the two fragments appeared as one line."],
    teacherNotes: ["The virtual Uno receives bytes before the sketch prints a reply. Sketch Serial shows unfinished text below the completed lines."],
    starterProject: starterProjects.serialEcho
  },
  {
    id: "lesson-voltage-divider",
    title: "Voltage Divider",
    level: "word",
    goal: "Measure the junction between two resistors using the virtual Uno ADC.",
    minutes: 10,
    concepts: ["voltage dividers", "analog voltage", "ADC counts"],
    materials: ["Arduino Blocks Lab with a local Uno compiler or cached firmware"],
    steps: [
      {
        title: "Trace the circuit",
        detail: "Follow the two 10 kΩ resistors from 5 V to ground. The net between them also reaches A0.",
        action: "wire"
      },
      {
        title: "Measure the junction",
        detail: "In Test, choose Compiled firmware, compile the sketch, then Run. This exercise models an unloaded divider on fixed rails.",
        action: "compiled-preview",
        checklist: [
          "Find A0 under ADC readings. Two equal resistors give 2.50 V with a 5 V reference.",
          "Check that the conversion is 512 and the sketch prints Divider: 512 in Sketch Serial.",
          "Pause, open Adjust A0 divider, and apply 20000 Ω for the lower resistor. Use ADC breakpoint to run to 682 and inspect the next conversion.",
          "Try scheduling the same edit after 250 ms in virtual time. Pause before the change and compare with the next matching conversion.",
          "Reset to clear a queued change and restore the original resistance values."
        ]
      }
    ],
    success: ["Students can locate the junction and relate half the reference voltage to roughly half of the ADC range."],
    starterProject: starterProjects.voltageDivider
  },
  {
    id: "lesson-tone-timing",
    title: "Tone Timing",
    level: "word",
    goal: "Compare the two frequencies reaching a virtual piezo buzzer.",
    minutes: 10,
    concepts: ["frequency", "period", "square wave"],
    materials: ["Arduino Blocks Lab with a local Uno compiler or cached firmware"],
    steps: [
      {
        title: "Find the two tones",
        detail: "Find the 440 Hz and 880 Hz tone blocks in Build. Both drive the buzzer on D8.",
        action: "build"
      },
      {
        title: "Measure the buzzer signal",
        detail: "Choose Compiled firmware in Test and compile the starter. Run at a slower speed to make the two tones and the quiet gaps easier to observe.",
        action: "compiled-preview",
        checklist: [
          "Find Buzzer signal. Look for readings near 440 Hz and 880 Hz.",
          "Watch for the signal to go idle during the gaps.",
          "Choose Enable sound to hear the two pitches while running. Pause or mute to silence them.",
          "Pause on each tone and compare the lengths of the cycles in Pin timing on D8."
        ]
      }
    ],
    success: ["Students can identify both measured frequencies and explain why the faster tone has a shorter period."],
    starterProject: starterProjects.toneTiming
  }
];

export const catalog: Catalog = {
  boards,
  components,
  blocks,
  lessons
};

export function getComponentDefinition(componentId: string): ComponentDefinition | undefined {
  return components.find((component) => component.id === componentId);
}

export type ExtensionParseResult = {
  manifest?: ExtensionManifest;
  errors: string[];
};

export type CatalogMergeResult = {
  catalog: Catalog;
  warnings: string[];
};

const boardFamilies: Array<BoardDefinition["family"]> = ["avr", "megaavr", "renesas", "esp32", "other"];
const componentCategories: Array<ComponentDefinition["category"]> = [
  "output",
  "input",
  "sensor",
  "display",
  "motion",
  "communication",
  "power"
];
const boardPinDirections: BoardPinDirection[] = [
  "input",
  "input-pullup",
  "output",
  "bidirectional",
  "bus",
  "power",
  "ground",
  "configuration"
];
const capabilityStates = ["supported", "partial", "unsupported", "planned"] as const;
const visualRenderers: ComponentVisualDescriptor["renderer"][] = ["builtin", "web-component", "svg", "custom"];
const bundledVisualRendererIds: Record<ComponentVisualDescriptor["renderer"], ReadonlySet<string>> = {
  builtin: new Set(["circuit-studio-generic"]),
  "web-component": new Set([
    "wokwi-led",
    "wokwi-resistor",
    "wokwi-pushbutton",
    "wokwi-potentiometer",
    "wokwi-servo",
    "wokwi-hc-sr04",
    "wokwi-dht22",
    "wokwi-lcd1602"
  ]),
  svg: new Set(),
  custom: new Set(["wokwi-neopixel-strip-composite"])
};
const simulationKinds: ComponentSimulationDescriptor["kind"][] = ["digital", "analog", "protocol", "hybrid", "custom"];
const blockCategories: Array<BlockDefinition["category"]> = ["logic", "input", "output", "display", "timing", "serial", "motion", "communication"];
const blockKinds = new Set(blocks.map((block) => block.kind));
const lessonStepActions: Array<NonNullable<LessonStep["action"]>> = ["build", "wire", "code", "test", "quick-preview", "compiled-preview", "pin-timing", "upload", "reflect"];
const projectSchemaVersions: ProjectDocument["schemaVersion"][] = ["1.0.0", "1.1.0", "2.0.0"];

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
}

function pinMap(value: unknown): PinMap | undefined {
  const candidate = record(value);
  if (!candidate) return undefined;
  return Object.values(candidate).every((item) => ["string", "number", "boolean"].includes(typeof item)) ? (candidate as PinMap) : undefined;
}

function partProperties(value: unknown): PartProperties | undefined {
  const candidate = record(value);
  if (!candidate) return undefined;
  return Object.values(candidate).every(
    (item) => item === null || ["string", "number", "boolean"].includes(typeof item)
  )
    ? (candidate as PartProperties)
    : undefined;
}

function stringRecord(value: unknown): Record<string, string> | undefined {
  const candidate = record(value);
  if (!candidate) return undefined;
  return Object.values(candidate).every((item) => typeof item === "string") ? (candidate as Record<string, string>) : undefined;
}

function boardPinDirectionRecord(value: unknown): Record<string, BoardPinDirection> | undefined {
  const candidate = stringRecord(value);
  if (!candidate) return undefined;
  return Object.values(candidate).every((item) => boardPinDirections.includes(item as BoardPinDirection))
    ? (candidate as Record<string, BoardPinDirection>)
    : undefined;
}

function capabilitySupport(value: unknown): ComponentCapabilities["visual"] | undefined {
  const candidate = record(value);
  if (!candidate || typeof candidate.state !== "string" || !capabilityStates.includes(candidate.state as (typeof capabilityStates)[number])) {
    return undefined;
  }
  const features = candidate.features === undefined ? undefined : stringArray(candidate.features);
  if (candidate.reason !== undefined && typeof candidate.reason !== "string") return undefined;
  if (candidate.features !== undefined && !features) return undefined;
  return {
    state: candidate.state as ComponentCapabilities["visual"]["state"],
    ...(typeof candidate.reason === "string" ? { reason: candidate.reason } : {}),
    ...(features ? { features } : {})
  };
}

function componentCapabilities(value: unknown): ComponentCapabilities | undefined {
  const candidate = record(value);
  if (!candidate) return undefined;
  const visual = capabilitySupport(candidate.visual);
  const simulation = capabilitySupport(candidate.simulation);
  return visual && simulation ? { visual, simulation } : undefined;
}

function visualDescriptor(value: unknown): ComponentVisualDescriptor | undefined {
  const candidate = record(value);
  const renderer = candidate?.renderer;
  const rendererId = typeof candidate?.rendererId === "string" ? candidate.rendererId.trim() : "";
  if (
    !candidate ||
    typeof renderer !== "string" ||
    !visualRenderers.includes(renderer as ComponentVisualDescriptor["renderer"]) ||
    !rendererId ||
    !bundledVisualRendererIds[renderer as ComponentVisualDescriptor["renderer"]].has(rendererId)
  ) {
    return undefined;
  }
  const properties = candidate.properties === undefined ? undefined : partProperties(candidate.properties);
  if (candidate.version !== undefined && typeof candidate.version !== "string") return undefined;
  if (rendererId.startsWith("wokwi-") && candidate.version !== undefined && candidate.version !== WOKWI_ELEMENTS_VERSION) return undefined;
  if (candidate.properties !== undefined && !properties) return undefined;
  return {
    renderer: renderer as ComponentVisualDescriptor["renderer"],
    rendererId,
    ...(typeof candidate.version === "string" ? { version: candidate.version } : {}),
    ...(properties ? { properties } : {})
  };
}

function simulationDescriptor(value: unknown): ComponentSimulationDescriptor | undefined {
  const candidate = record(value);
  if (
    !candidate ||
    typeof candidate.kind !== "string" ||
    !simulationKinds.includes(candidate.kind as ComponentSimulationDescriptor["kind"]) ||
    typeof candidate.modelId !== "string" ||
    !candidate.modelId.trim()
  ) {
    return undefined;
  }
  const parameters = candidate.parameters === undefined ? undefined : partProperties(candidate.parameters);
  if (candidate.version !== undefined && typeof candidate.version !== "string") return undefined;
  if (candidate.parameters !== undefined && !parameters) return undefined;
  return {
    kind: candidate.kind as ComponentSimulationDescriptor["kind"],
    modelId: candidate.modelId,
    ...(typeof candidate.version === "string" ? { version: candidate.version } : {}),
    ...(parameters ? { parameters } : {})
  };
}

function runtimeTemplate(value: unknown): ComponentDefinition["runtime"] | undefined {
  if (value === undefined) return undefined;
  const candidate = record(value);
  if (!candidate) return undefined;
  const runtime: ComponentDefinition["runtime"] = {};
  for (const key of ["includes", "globals", "setup", "loop"] as const) {
    const lines = stringArray(candidate[key]);
    if (candidate[key] !== undefined && !lines) return undefined;
    if (lines) runtime[key] = lines;
  }
  if (candidate.libraries !== undefined) {
    if (!Array.isArray(candidate.libraries)) return undefined;
    const parsedLibraries: Array<LibraryDependency | undefined> = candidate.libraries.map((library) => {
      const item = record(library);
      if (!item || typeof item.name !== "string") return undefined;
      return {
        name: item.name,
        ...(typeof item.installName === "string" ? { installName: item.installName } : {}),
        ...(typeof item.version === "string" ? { version: item.version } : {})
      };
    });
    if (parsedLibraries.some((library) => !library)) return undefined;
    runtime.libraries = parsedLibraries as LibraryDependency[];
  }
  return runtime;
}

function wiring(value: unknown): ComponentDefinition["wiring"] | undefined {
  if (!Array.isArray(value)) return undefined;
  const parsed = value.map((wire) => {
    const item = record(wire);
    if (!item || typeof item.label !== "string" || typeof item.from !== "string" || typeof item.to !== "string") return undefined;
    return {
      label: item.label,
      from: item.from,
      to: item.to,
      ...(typeof item.note === "string" ? { note: item.note } : {})
    };
  });
  return parsed.some((wire) => !wire) ? undefined : (parsed as ComponentDefinition["wiring"]);
}

function parseBoard(value: unknown, errors: string[], path: string): BoardDefinition | undefined {
  const item = record(value);
  if (!item) {
    errors.push(`${path} must be an object.`);
    return undefined;
  }
  const family = item.family;
  if (
    typeof item.id !== "string" ||
    typeof item.name !== "string" ||
    typeof item.fqbn !== "string" ||
    typeof family !== "string" ||
    !boardFamilies.includes(family as BoardDefinition["family"])
  ) {
    errors.push(`${path} is missing required board fields.`);
    return undefined;
  }
  const digitalPins = stringArray(item.digitalPins);
  const analogPins = stringArray(item.analogPins);
  const pwmPins = stringArray(item.pwmPins);
  if (!digitalPins || !analogPins || !pwmPins) {
    errors.push(`${path} pins must be string arrays.`);
    return undefined;
  }
  return {
    id: item.id,
    name: item.name,
    fqbn: item.fqbn,
    family: family as BoardDefinition["family"],
    digitalPins,
    analogPins,
    pwmPins,
    ...(record(item.i2cPins)?.sda && record(item.i2cPins)?.scl
      ? { i2cPins: { sda: String(record(item.i2cPins)?.sda), scl: String(record(item.i2cPins)?.scl) } }
      : {}),
    ...(record(item.spiPins)?.mosi && record(item.spiPins)?.miso && record(item.spiPins)?.sck
      ? {
          spiPins: {
            mosi: String(record(item.spiPins)?.mosi),
            miso: String(record(item.spiPins)?.miso),
            sck: String(record(item.spiPins)?.sck)
          }
        }
      : {})
  };
}

function parseComponent(value: unknown, errors: string[], path: string): ComponentDefinition | undefined {
  const item = record(value);
  if (!item) {
    errors.push(`${path} must be an object.`);
    return undefined;
  }
  const category = item.category;
  if (
    typeof item.id !== "string" ||
    typeof item.name !== "string" ||
    typeof item.description !== "string" ||
    typeof category !== "string" ||
    !componentCategories.includes(category as ComponentDefinition["category"])
  ) {
    errors.push(`${path} is missing required component fields.`);
    return undefined;
  }
  const defaultPins = pinMap(item.defaultPins);
  const pinLabels = stringRecord(item.pinLabels);
  const directions = boardPinDirectionRecord(item.boardPinDirections);
  const wiringHints = wiring(item.wiring);
  const runtime = runtimeTemplate(item.runtime);
  const simulatorHints = stringArray(item.simulatorHints);
  const capabilities = componentCapabilities(item.capabilities);
  const visual = visualDescriptor(item.visual);
  const simulation = simulationDescriptor(item.simulation);
  if (
    !defaultPins ||
    !pinLabels ||
    !wiringHints ||
    (item.boardPinDirections !== undefined && !directions) ||
    (item.runtime !== undefined && !runtime) ||
    (item.simulatorHints !== undefined && !simulatorHints) ||
    (item.capabilities !== undefined && !capabilities) ||
    (item.visual !== undefined && !visual) ||
    (item.simulation !== undefined && !simulation)
  ) {
    errors.push(`${path} has invalid pins, wiring, runtime, capabilities, or visual/simulation descriptors.`);
    return undefined;
  }
  return {
    id: item.id,
    name: item.name,
    category: category as ComponentDefinition["category"],
    description: item.description,
    defaultPins,
    pinLabels,
    ...(directions ? { boardPinDirections: directions } : {}),
    wiring: wiringHints,
    ...(runtime ? { runtime } : {}),
    ...(simulatorHints ? { simulatorHints } : {}),
    capabilities: capabilities ?? {
      visual: { state: "unsupported", reason: "This extension did not declare a visual capability." },
      simulation: { state: "unsupported", reason: "This extension did not declare a simulation capability." }
    },
    ...(visual ? { visual } : {}),
    ...(simulation ? { simulation } : {})
  };
}

function parseBlock(value: unknown, errors: string[], path: string): BlockDefinition | undefined {
  const item = record(value);
  if (!item) {
    errors.push(`${path} must be an object.`);
    return undefined;
  }
  if (
    typeof item.id !== "string" ||
    typeof item.label !== "string" ||
    typeof item.description !== "string" ||
    typeof item.category !== "string" ||
    !blockCategories.includes(item.category as BlockDefinition["category"]) ||
    typeof item.kind !== "string" ||
    !blockKinds.has(item.kind as BlockDefinition["kind"]) ||
    !Array.isArray(item.inputs)
  ) {
    errors.push(`${path} is missing required block fields or uses an unsupported block kind.`);
    return undefined;
  }
  return {
    id: item.id,
    label: item.label,
    category: item.category as BlockDefinition["category"],
    kind: item.kind as BlockDefinition["kind"],
    inputs: item.inputs as BlockDefinition["inputs"],
    description: item.description
  };
}

function lessonSteps(value: unknown): LessonStep[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return undefined;
  const parsed = value.map((step) => {
    const item = record(step);
    if (!item || typeof item.title !== "string" || typeof item.detail !== "string") return undefined;
    const action = item.action;
    const checklist = stringArray(item.checklist);
    let parsedAction: LessonStep["action"] | undefined;
    if (action !== undefined) {
      if (typeof action !== "string" || !lessonStepActions.includes(action as NonNullable<LessonStep["action"]>)) return undefined;
      parsedAction = action as NonNullable<LessonStep["action"]>;
    }
    if (item.checklist !== undefined && !checklist) return undefined;
    return {
      title: item.title,
      detail: item.detail,
      ...(parsedAction ? { action: parsedAction } : {}),
      ...(checklist ? { checklist } : {})
    };
  });
  return parsed.some((step) => !step) ? undefined : (parsed as LessonStep[]);
}

function parseLesson(value: unknown, errors: string[], path: string): LessonDefinition | undefined {
  const item = record(value);
  const starterProject = record(item?.starterProject);
  const concepts = stringArray(item?.concepts);
  const materials = stringArray(item?.materials);
  const steps = item?.steps === undefined ? undefined : lessonSteps(item.steps);
  const success = stringArray(item?.success);
  const teacherNotes = stringArray(item?.teacherNotes);
  if (
    !item ||
    typeof item.id !== "string" ||
    typeof item.title !== "string" ||
    typeof item.goal !== "string" ||
    !["icon", "word", "text"].includes(String(item.level)) ||
    (item.minutes !== undefined && typeof item.minutes !== "number") ||
    (item.concepts !== undefined && !concepts) ||
    (item.materials !== undefined && !materials) ||
    (item.steps !== undefined && !steps) ||
    (item.success !== undefined && !success) ||
    (item.teacherNotes !== undefined && !teacherNotes) ||
    !starterProject ||
    !projectSchemaVersions.includes(starterProject.schemaVersion as ProjectDocument["schemaVersion"]) ||
    (starterProject.schemaVersion === "2.0.0" && !Array.isArray(starterProject.nets)) ||
    typeof starterProject.name !== "string" ||
    typeof starterProject.boardId !== "string" ||
    !Array.isArray(starterProject.components) ||
    !Array.isArray(starterProject.program)
  ) {
    errors.push(`${path} is missing required lesson or starter project fields.`);
    return undefined;
  }
  return {
    id: item.id,
    title: item.title,
    level: item.level as LessonDefinition["level"],
    goal: item.goal,
    ...(typeof item.minutes === "number" ? { minutes: item.minutes } : {}),
    ...(concepts ? { concepts } : {}),
    ...(materials ? { materials } : {}),
    ...(steps ? { steps } : {}),
    ...(success ? { success } : {}),
    ...(teacherNotes ? { teacherNotes } : {}),
    starterProject: starterProject as ProjectDocument
  };
}

function parseArray<T>(
  value: unknown,
  errors: string[],
  path: string,
  parser: (item: unknown, errors: string[], path: string) => T | undefined
): T[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push(`${path} must be an array.`);
    return undefined;
  }
  return value.map((item, index) => parser(item, errors, `${path}[${index}]`)).filter(Boolean) as T[];
}

export function parseExtensionManifest(value: unknown): ExtensionParseResult {
  const errors: string[] = [];
  const item = record(value);
  if (!item) return { errors: ["Extension manifest must be a JSON object."] };
  if (item.formatVersion !== "1.0.0") errors.push("formatVersion must be 1.0.0.");
  if (typeof item.id !== "string" || !/^[a-z0-9][a-z0-9._-]+$/.test(item.id)) errors.push("id must use lowercase pack id syntax.");
  if (typeof item.name !== "string" || !item.name.trim()) errors.push("name is required.");
  if (typeof item.version !== "string" || !item.version.trim()) errors.push("version is required.");

  const parsedBoards = parseArray(item.boards, errors, "boards", parseBoard);
  const parsedComponents = parseArray(item.components, errors, "components", parseComponent);
  const parsedBlocks = parseArray(item.blocks, errors, "blocks", parseBlock);
  const parsedLessons = parseArray(item.lessons, errors, "lessons", parseLesson);

  if (errors.length > 0 || typeof item.id !== "string" || typeof item.name !== "string" || typeof item.version !== "string") {
    return { errors };
  }

  return {
    errors: [],
    manifest: {
      formatVersion: "1.0.0",
      id: item.id,
      name: item.name,
      version: item.version,
      boards: parsedBoards ?? [],
      components: parsedComponents ?? [],
      blocks: parsedBlocks ?? [],
      lessons: parsedLessons ?? []
    }
  };
}

function mergeById<T extends { id: string }>(base: T[], additions: T[] | undefined, label: string, warnings: string[]): T[] {
  const next = new Map(base.map((item) => [item.id, item]));
  for (const item of additions ?? []) {
    if (next.has(item.id)) warnings.push(`${label} ${item.id} replaced an existing definition.`);
    next.set(item.id, item);
  }
  return Array.from(next.values());
}

export function mergeExtensionManifest(base: Catalog, manifest: ExtensionManifest): CatalogMergeResult {
  const warnings: string[] = [];
  return {
    catalog: {
      boards: mergeById(base.boards, manifest.boards, "Board", warnings),
      components: mergeById(base.components, manifest.components, "Component", warnings),
      blocks: mergeById(base.blocks, manifest.blocks, "Block", warnings),
      lessons: mergeById(base.lessons, manifest.lessons, "Lesson", warnings)
    },
    warnings
  };
}
