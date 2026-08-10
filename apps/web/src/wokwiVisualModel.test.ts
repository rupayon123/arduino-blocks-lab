import { describe, expect, it } from "vitest";
import { components } from "@abl/catalog";
import { createWokwiVisualState, activeLowButtonValue, normalizePotentiometerInput, parseRuntimeRgb } from "./wokwiVisualModel";

function definition(id: string) {
  return components.find((component) => component.id === id);
}

describe("Wokwi visual state", () => {
  it("maps active-high LED runtime state", () => {
    const visual = createWokwiVisualState(
      { id: "led-1", componentId: "led", label: "External LED", pins: { signal: 8 } },
      definition("led"),
      { value: "HIGH" }
    );
    expect(visual).toMatchObject({ kind: "led", value: true, brightness: 1, builtIn: false });
  });

  it("maps resistor values to the locally bundled visual", () => {
    const visual = createWokwiVisualState(
      { id: "r1", componentId: "resistor", label: "LED resistor", pins: { a: "NC", b: "NC", resistance: 330 } },
      definition("resistor"),
      undefined
    );
    expect(visual).toEqual({ kind: "resistor", tag: "wokwi-resistor", value: "330" });
  });

  it("uses active-low button values", () => {
    expect(activeLowButtonValue(true)).toBe("LOW");
    expect(activeLowButtonValue(false)).toBe("HIGH");
    const visual = createWokwiVisualState(
      { id: "button-1", componentId: "button", label: "Button", pins: { signal: 2 } },
      definition("button"),
      { STATE: "LOW" }
    );
    expect(visual).toMatchObject({ kind: "button", pressed: true });
  });

  it("clamps potentiometer and servo values", () => {
    expect(normalizePotentiometerInput(2048)).toBe(1023);
    const visual = createWokwiVisualState(
      { id: "servo-1", componentId: "servo", label: "Servo", pins: { signal: 9 } },
      definition("servo"),
      { angle: 181 }
    );
    expect(visual).toMatchObject({ kind: "servo", angle: 180 });
  });

  it("normalizes NeoPixel channels for the element API", () => {
    expect(parseRuntimeRgb("rgb(255, 128, 0)")).toEqual({ red: 1, green: 128 / 255, blue: 0 });
    const visual = createWokwiVisualState(
      { id: "pixels-1", componentId: "neopixel-strip", label: "Pixels", pins: { signal: 5, count: 2 } },
      definition("neopixel-strip"),
      { neopixel: "rgb(255, 0, 0)", neopixelPixels: "#123456,#A55AC3" }
    );
    expect(visual).toMatchObject({
      kind: "neopixel-strip",
      count: 2,
      pixels: [
        { red: 0x12 / 255, green: 0x34 / 255, blue: 0x56 / 255 },
        { red: 0xa5 / 255, green: 0x5a / 255, blue: 0xc3 / 255 }
      ]
    });
  });

  it("passes LCD text through the visual adapter", () => {
    const visual = createWokwiVisualState(
      { id: "lcd-1", componentId: "lcd-1602-i2c", label: "LCD", pins: {} },
      definition("lcd-1602-i2c"),
      { lastText: "Hello" }
    );
    expect(visual).toEqual({ kind: "lcd1602", tag: "wokwi-lcd1602", text: "Hello", pins: "i2c" });
  });
});
