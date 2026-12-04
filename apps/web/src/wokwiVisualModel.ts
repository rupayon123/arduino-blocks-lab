import type { ComponentDefinition, ComponentInstance, PinValue } from "@abl/block-schema";

export type WokwiVisualState =
  | { kind: "led"; tag: "wokwi-led"; value: boolean; brightness: number; color: string; builtIn: boolean }
  | { kind: "resistor"; tag: "wokwi-resistor"; value: string }
  | { kind: "button"; tag: "wokwi-pushbutton"; pressed: boolean; color: string }
  | { kind: "potentiometer"; tag: "wokwi-potentiometer"; value: number; min: number; max: number; step: number }
  | { kind: "servo"; tag: "wokwi-servo"; angle: number }
  | { kind: "ultrasonic"; tag: "wokwi-hc-sr04" }
  | { kind: "dht22"; tag: "wokwi-dht22" }
  | { kind: "lcd1602"; tag: "wokwi-lcd1602"; text: string; pins: "i2c"; backlight?: boolean }
  | {
      kind: "neopixel-strip";
      tag: "wokwi-neopixel";
      count: number;
      red: number;
      green: number;
      blue: number;
      pixels: Array<{ red: number; green: number; blue: number }>;
    }
  | { kind: "fallback"; tag: null; reason: string };

function stateValue(state: Record<string, PinValue> | undefined, ...keys: string[]) {
  if (!state) return undefined;
  const entries = new Map(Object.entries(state).map(([key, value]) => [key.toUpperCase(), value]));
  for (const key of keys) {
    const value = entries.get(key.toUpperCase());
    if (value !== undefined) return value;
  }
  return undefined;
}

function numberValue(value: unknown, fallback: number, minimum: number, maximum: number) {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

export function isLogicHigh(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value > 0;
  return ["HIGH", "ON", "TRUE", "1"].includes(String(value ?? "").trim().toUpperCase());
}

export function activeLowButtonValue(pressed: boolean): "LOW" | "HIGH" {
  return pressed ? "LOW" : "HIGH";
}

export function normalizePotentiometerInput(value: unknown) {
  return Math.round(numberValue(value, 512, 0, 1023));
}

export function normalizeServoAngle(value: unknown) {
  return Math.round(numberValue(value, 90, 0, 180));
}

export function parseRuntimeRgb(value: unknown) {
  const match = /^rgb\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)$/iu.exec(String(value ?? ""));
  const channels = match ? match.slice(1, 4).map((channel) => numberValue(channel, 0, 0, 255) / 255) : [0, 0, 0];
  return { red: channels[0] ?? 0, green: channels[1] ?? 0, blue: channels[2] ?? 0 };
}

export function parseRuntimePixelCodes(value: unknown, expectedCount?: number): string[] | undefined {
  if (typeof value !== "string") return undefined;
  const pixels = value.split(",").map((pixel) => pixel.trim().toUpperCase());
  if (pixels.length > 64 || (expectedCount !== undefined && pixels.length !== expectedCount)) return undefined;
  return pixels.every((pixel) => /^#[0-9A-F]{6}$/u.test(pixel)) ? pixels : undefined;
}

function parseRuntimePixelFrame(
  value: unknown,
  count: number,
  fallback: { red: number; green: number; blue: number }
) {
  const pixels = parseRuntimePixelCodes(value, count);
  return pixels?.map((pixel) => ({
    red: Number.parseInt(pixel.slice(1, 3), 16) / 255,
    green: Number.parseInt(pixel.slice(3, 5), 16) / 255,
    blue: Number.parseInt(pixel.slice(5, 7), 16) / 255
  })) ?? Array.from({ length: count }, () => ({ ...fallback }));
}

export function createWokwiVisualState(
  instance: ComponentInstance,
  definition: ComponentDefinition | undefined,
  runtimeState: Record<string, PinValue> | undefined
): WokwiVisualState {
  const rendererId = definition?.visual?.rendererId;
  const componentId = definition?.id ?? instance.componentId;
  const selected = rendererId?.startsWith("wokwi-") ? rendererId : componentId;

  switch (selected) {
    case "wokwi-led":
    case "led": {
      const signal = stateValue(runtimeState, "VALUE", "SIGNAL", "LED");
      const builtIn = instance.label.toLowerCase().includes("built-in") && String(instance.pins.signal) === "13";
      return { kind: "led", tag: "wokwi-led", value: isLogicHigh(signal), brightness: isLogicHigh(signal) ? 1 : 0, color: "red", builtIn };
    }
    case "wokwi-resistor":
    case "resistor": {
      const resistance = instance.values?.resistance ?? instance.configuration?.resistance ?? instance.pins.resistance ?? 220;
      return { kind: "resistor", tag: "wokwi-resistor", value: String(numberValue(resistance, 220, 1, 10_000_000)) };
    }
    case "wokwi-pushbutton":
    case "button": {
      const raw = stateValue(runtimeState, "STATE", "SIGNAL", "BUTTON");
      return { kind: "button", tag: "wokwi-pushbutton", pressed: raw === undefined ? false : !isLogicHigh(raw), color: "green" };
    }
    case "wokwi-potentiometer":
    case "potentiometer":
      return {
        kind: "potentiometer",
        tag: "wokwi-potentiometer",
        value: normalizePotentiometerInput(stateValue(runtimeState, "VALUE", "SIGNAL")),
        min: 0,
        max: 1023,
        step: 1
      };
    case "wokwi-servo":
    case "servo":
      return { kind: "servo", tag: "wokwi-servo", angle: normalizeServoAngle(stateValue(runtimeState, "ANGLE")) };
    case "wokwi-hc-sr04":
    case "ultrasonic-hcsr04":
      return { kind: "ultrasonic", tag: "wokwi-hc-sr04" };
    case "wokwi-dht22":
    case "dht11":
    case "dht22":
      return { kind: "dht22", tag: "wokwi-dht22" };
    case "wokwi-lcd1602":
    case "lcd-1602-i2c": {
      const backlight = stateValue(runtimeState, "BACKLIGHT");
      return {
        kind: "lcd1602",
        tag: "wokwi-lcd1602",
        text: String(stateValue(runtimeState, "LASTTEXT") ?? "Arduino Blocks Lab"),
        pins: "i2c",
        ...(typeof backlight === "boolean" ? { backlight } : {})
      };
    }
    case "wokwi-neopixel-strip-composite":
    case "neopixel-strip": {
      const rgb = parseRuntimeRgb(stateValue(runtimeState, "NEOPIXEL", "RGB", "SIGNAL"));
      const count = Math.max(1, Math.min(64, Math.round(numberValue(instance.pins.count, 8, 1, 64))));
      return {
        kind: "neopixel-strip",
        tag: "wokwi-neopixel",
        count,
        ...rgb,
        pixels: parseRuntimePixelFrame(stateValue(runtimeState, "NEOPIXELPIXELS"), count, rgb)
      };
    }
    default:
      return { kind: "fallback", tag: null, reason: definition?.capabilities?.visual.reason ?? "No approved component visual is registered." };
  }
}
