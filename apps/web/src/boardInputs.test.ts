import { describe, expect, it } from "vitest";
import type { ProjectDocument } from "@abl/block-schema";
import { components as definitions, starterProjects } from "@abl/catalog";
import { boardInputsFromConnections, resolveRuntimeBoardInputValues } from "./boardInputs";

const project: ProjectDocument = {
  schemaVersion: "1.1.0",
  name: "Input directions",
  boardId: "arduino-uno",
  components: [
    { id: "led_1", componentId: "led", label: "LED", pins: { signal: 13 } },
    { id: "button_1", componentId: "button", label: "Button", pins: { signal: 2 } },
    { id: "pot_1", componentId: "potentiometer", label: "Knob", pins: { signal: "A0" } },
    { id: "pir_1", componentId: "pir", label: "Motion", pins: { signal: 3 } },
    { id: "distance_1", componentId: "ultrasonic-hcsr04", label: "Distance", pins: { trigger: 6, echo: 7 } }
  ],
  connections: [
    { id: "led", componentId: "led_1", pin: "signal", boardPin: "13" },
    { id: "button", componentId: "button_1", pin: "signal", boardPin: "2" },
    { id: "pot", componentId: "pot_1", pin: "signal", boardPin: "A0" },
    { id: "pir", componentId: "pir_1", pin: "signal", boardPin: "D3" },
    { id: "trigger", componentId: "distance_1", pin: "trigger", boardPin: "6" },
    { id: "echo", componentId: "distance_1", pin: "echo", boardPin: "7" }
  ],
  program: []
};

describe("boardInputsFromConnections", () => {
  it("exposes only pins that the board reads", () => {
    expect(boardInputsFromConnections(project, project.components, definitions)).toEqual([
      {
        pin: "2",
        componentId: "button_1",
        componentLabel: "Button",
        pinName: "signal",
        control: { kind: "input-pullup", defaultValue: "HIGH", pressedValue: "LOW", releasedValue: "HIGH" }
      },
      {
        pin: "A0",
        componentId: "pot_1",
        componentLabel: "Knob",
        pinName: "signal",
        control: { kind: "analog", min: 0, max: 1023, step: 1, defaultValue: 512 }
      },
      {
        pin: "3",
        componentId: "pir_1",
        componentLabel: "Motion",
        pinName: "signal",
        control: { kind: "digital", defaultValue: "LOW", lowValue: "LOW", highValue: "HIGH" }
      },
      {
        pin: "7",
        componentId: "distance_1",
        componentLabel: "Distance",
        pinName: "echo",
        target: { kind: "component", componentId: "distance_1", key: "targetDistanceCm" },
        control: { kind: "ultrasonic-distance", min: 2, max: 400, step: 1, defaultValue: 42, unit: "cm" }
      }
    ]);
  });

  it("uses safe category fallbacks for older extension definitions", () => {
    const legacyDefinitions = definitions.map((definition) =>
      definition.id === "button" ? { ...definition, boardPinDirections: undefined } : definition
    );

    expect(boardInputsFromConnections(project, project.components, legacyDefinitions).find((entry) => entry.componentId === "button_1")).toMatchObject({
      control: { kind: "input-pullup" }
    });
  });

  it("keeps the Button LED fixture's passive D8 resistor out of the input controls", () => {
    expect(
      boardInputsFromConnections(
        starterProjects.buttonLed,
        starterProjects.buttonLed.components,
        definitions
      ).map((entry) => ({ pin: entry.pin, label: entry.componentLabel, kind: entry.control.kind }))
    ).toEqual([{ pin: "2", label: "Start Button", kind: "input-pullup" }]);
  });

  it("exposes DHT weather readings as bounded component controls, never a raw data-wire toggle", () => {
    const sensorId = starterProjects.dhtDisplay.components.find((component) => component.componentId === "dht22")!.id;

    expect(
      boardInputsFromConnections(
        starterProjects.dhtDisplay,
        starterProjects.dhtDisplay.components,
        definitions
      )
    ).toEqual([
      {
        pin: "4",
        componentId: sensorId,
        componentLabel: "Weather Sensor",
        pinName: "temperature",
        target: { kind: "component", componentId: sensorId, key: "temperatureC" },
        control: {
          kind: "component-range",
          label: "Temperature",
          min: -40,
          max: 80,
          step: 1,
          defaultValue: 22,
          unit: "°C"
        }
      },
      {
        pin: "4",
        componentId: sensorId,
        componentLabel: "Weather Sensor",
        pinName: "humidity",
        target: { kind: "component", componentId: sensorId, key: "humidity" },
        control: {
          kind: "component-range",
          label: "Humidity",
          min: 0,
          max: 100,
          step: 1,
          defaultValue: 45,
          unit: "% RH"
        }
      }
    ]);
  });

  it("seeds compiled firmware with safe defaults while preserving chosen input values", () => {
    const inputs = boardInputsFromConnections(project, project.components, definitions);
    expect(resolveRuntimeBoardInputValues(inputs)).toEqual([
      { pin: "2", value: "HIGH" },
      { pin: "A0", value: 512 },
      { pin: "3", value: "LOW" },
      {
        pin: "7",
        target: { kind: "component", componentId: "distance_1", key: "targetDistanceCm" },
        value: 42
      }
    ]);
    expect(resolveRuntimeBoardInputValues(inputs, { D2: "LOW", A0: 777, 3: "HIGH" })).toEqual([
      { pin: "2", value: "LOW" },
      { pin: "A0", value: 777 },
      { pin: "3", value: "HIGH" },
      {
        pin: "7",
        target: { kind: "component", componentId: "distance_1", key: "targetDistanceCm" },
        value: 42
      }
    ]);
  });

  it("exposes the HC-SR04 as one bounded target-distance control, never an Echo logic toggle", () => {
    const inputs = boardInputsFromConnections(
      starterProjects.ultrasonicDistance,
      starterProjects.ultrasonicDistance.components,
      definitions
    );

    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      pinName: "echo",
      target: {
        kind: "component",
        componentId: starterProjects.ultrasonicDistance.components[0]?.id,
        key: "targetDistanceCm"
      },
      control: { kind: "ultrasonic-distance", min: 2, max: 400, defaultValue: 42, unit: "cm" }
    });
  });

  it("falls back to the analog midpoint when an older snapshot stored a logic value for A0", () => {
    const inputs = boardInputsFromConnections(project, project.components, definitions);

    expect(resolveRuntimeBoardInputValues(inputs, { A0: "LOW" }).find((entry) => entry.pin === "A0")).toEqual({
      pin: "A0",
      value: 512
    });
  });
});
