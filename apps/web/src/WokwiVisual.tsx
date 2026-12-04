import { createElement, useEffect, useRef } from "react";
import type {
  LCD1602Element,
  LEDElement,
  NeoPixelElement,
  PotentiometerElement,
  PushbuttonElement,
  ResistorElement,
  ServoElement
} from "@wokwi/elements";
import type { WokwiVisualState } from "./wokwiVisualModel";

type Props = {
  label: string;
  visual: WokwiVisualState;
  onButtonChange?: (pressed: boolean) => void;
  onPotentiometerChange?: (value: number) => void;
};

export default function WokwiVisual({ label, visual, onButtonChange, onPotentiometerChange }: Props) {
  const elementRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const element = elementRef.current;
    if (!element || visual.kind === "fallback" || visual.kind === "neopixel-strip") return;

    if (visual.kind === "led") {
      Object.assign(element as LEDElement, {
        value: visual.value,
        brightness: visual.brightness,
        color: visual.color,
        label
      });
    } else if (visual.kind === "resistor") {
      Object.assign(element as ResistorElement, { value: visual.value });
    } else if (visual.kind === "button") {
      Object.assign(element as PushbuttonElement, { pressed: visual.pressed, color: visual.color, label });
    } else if (visual.kind === "potentiometer") {
      Object.assign(element as PotentiometerElement, {
        value: visual.value,
        min: visual.min,
        max: visual.max,
        step: visual.step
      });
    } else if (visual.kind === "servo") {
      Object.assign(element as ServoElement, { angle: visual.angle });
    } else if (visual.kind === "lcd1602") {
      Object.assign(element as LCD1602Element, { text: visual.text, pins: visual.pins, backlight: visual.backlight ?? true });
    }
  }, [label, visual]);

  useEffect(() => {
    const element = elementRef.current;
    if (!element || visual.kind !== "button" || !onButtonChange) return;
    const press = () => onButtonChange(true);
    const release = () => onButtonChange(false);
    element.addEventListener("button-press", press);
    element.addEventListener("button-release", release);
    return () => {
      element.removeEventListener("button-press", press);
      element.removeEventListener("button-release", release);
    };
  }, [onButtonChange, visual.kind]);

  useEffect(() => {
    const element = elementRef.current;
    if (!element || visual.kind !== "potentiometer" || !onPotentiometerChange) return;
    const input = (event: Event) => {
      const value = Number((event.currentTarget as PotentiometerElement).value);
      if (Number.isFinite(value)) onPotentiometerChange(value);
    };
    element.addEventListener("input", input);
    return () => element.removeEventListener("input", input);
  }, [onPotentiometerChange, visual.kind]);

  if (visual.kind === "fallback") {
    return (
      <span className="wokwi-visual-fallback" role="img" aria-label={`${label}. ${visual.reason}`}>
        <strong>{label}</strong>
        <small>Visual preview unavailable</small>
      </span>
    );
  }

  if (visual.kind === "neopixel-strip") {
    return (
      <span className="wokwi-neopixel-strip" role="img" aria-label={`${label}, ${visual.count} pixels`}>
        {Array.from({ length: visual.count }, (_, index) =>
          createElement("wokwi-neopixel", {
            key: index,
            ref: (element: NeoPixelElement | null) => {
              const pixel = visual.pixels[index] ?? visual;
              if (element) Object.assign(element, { r: pixel.red, g: pixel.green, b: pixel.blue });
            },
            "aria-hidden": "true"
          })
        )}
      </span>
    );
  }

  return createElement(visual.tag, { ref: elementRef, "aria-label": label });
}
