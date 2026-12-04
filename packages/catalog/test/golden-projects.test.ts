import { describe, expect, it } from "vitest";
import type { CircuitNet, ProjectDocument } from "@abl/block-schema";
import { components, goldenProjects, lessons, starterProjects } from "../src";

function component(project: ProjectDocument, componentId: string) {
  const instance = project.components.find((candidate) => candidate.componentId === componentId);
  if (!instance) throw new Error(`${project.name} is missing ${componentId}`);
  return instance;
}

function endpointSignatures(net: CircuitNet) {
  return net.endpoints.map((endpoint) => {
    if (endpoint.kind === "board-pin") return `board:${endpoint.boardId}:${endpoint.pin}`;
    if (endpoint.kind === "component-pin") return `component:${endpoint.componentId}:${endpoint.pin}`;
    if (endpoint.kind === "breadboard-hole") return `breadboard-hole:${endpoint.breadboardId}:${endpoint.hole}`;
    if (endpoint.kind === "breadboard-rail") return `breadboard-rail:${endpoint.breadboardId}:${endpoint.rail}:${endpoint.segment ?? ""}`;
    return `loose:${endpoint.id}`;
  }).sort();
}

function expectNet(project: ProjectDocument, netId: string, signatures: string[]) {
  const net = project.nets?.find((candidate) => candidate.id === netId);
  expect(net, `${project.name} net ${netId}`).toBeDefined();
  expect(endpointSignatures(net!)).toEqual([...signatures].sort());
}

function boardPins(project: ProjectDocument) {
  return Array.from(new Set(
    (project.nets ?? []).flatMap((net) =>
      net.endpoints
        .filter((endpoint) => endpoint.kind === "board-pin" && endpoint.boardId === project.boardId)
        .map((endpoint) => endpoint.pin)
    )
  )).sort();
}

function directAssignments(project: ProjectDocument) {
  return (project.nets ?? []).flatMap((net) => {
    const boardEndpoints = net.endpoints.filter(
      (endpoint) => endpoint.kind === "board-pin" && endpoint.boardId === project.boardId
    );
    const componentEndpoints = net.endpoints.filter((endpoint) => endpoint.kind === "component-pin");
    return boardEndpoints.flatMap((boardEndpoint) =>
      componentEndpoints.map((componentEndpoint) =>
        `${componentEndpoint.componentId}:${componentEndpoint.pin}:${boardEndpoint.pin}`
      )
    );
  }).sort();
}

describe("golden project contracts", () => {
  it("publishes all seven approved v2 Uno fixtures with valid canonical wires", () => {
    expect(goldenProjects.map((entry) => entry.id)).toEqual([
      "blink",
      "external-led",
      "button-led",
      "potentiometer-servo",
      "hc-sr04-serial",
      "weather-lcd",
      "neopixel-glow"
    ]);

    for (const { project } of goldenProjects) {
      expect(project.schemaVersion).toBe("2.0.0");
      expect(project.boardId).toBe("arduino-uno");
      expect(project.nets).toBeDefined();
      if (project !== starterProjects.blink) expect(project.nets?.length).toBeGreaterThan(0);
      const legacyAssignments = (project.pinAssignments ?? [])
        .map((assignment) => `${assignment.componentId}:${assignment.pin}:${assignment.boardPin}`)
        .sort();
      const legacyConnections = (project.connections ?? [])
        .map((connection) => `${connection.componentId}:${connection.pin}:${connection.boardPin}`)
        .sort();
      expect(legacyAssignments).toEqual(directAssignments(project));
      expect(legacyConnections).toEqual(directAssignments(project));

      for (const net of project.nets ?? []) {
        const endpointIds = new Set(net.endpoints.map((endpoint) => endpoint.id));
        expect(endpointIds.size).toBe(net.endpoints.length);
        expect(net.wires.length).toBe(net.endpoints.length - 1);
        for (const wire of net.wires) {
          expect(endpointIds.has(wire.fromEndpointId)).toBe(true);
          expect(endpointIds.has(wire.toEndpointId)).toBe(true);
        }
      }
    }
  });

  it("gives every golden starter a matching guided lesson", () => {
    const goldenLessons = lessons.filter(({ starterProject }) => goldenProjects.some(({ project }) => project === starterProject));
    expect(goldenLessons.map((lesson) => lesson.id)).toEqual([
      "lesson-blink",
      "lesson-external-led",
      "lesson-button-led",
      "lesson-servo-knob",
      "lesson-distance",
      "lesson-weather",
      "lesson-neopixel"
    ]);
    expect(goldenLessons.map((lesson) => lesson.starterProject.name)).toEqual(
      goldenProjects.map(({ project }) => project.name)
    );
  });

  it("locks built-in Blink to D13 with 1000 ms HIGH and LOW phases", () => {
    const project = starterProjects.blink;
    const led = component(project, "led");

    expect(project.components.map((item) => item.componentId)).toEqual(["led"]);
    expect(led).toMatchObject({ label: "Built-in LED", pins: { signal: 13 } });
    expect(project.program).toEqual([
      { kind: "digital-write", componentId: led.id, value: "HIGH" },
      { kind: "delay", ms: 1000 },
      { kind: "digital-write", componentId: led.id, value: "LOW" },
      { kind: "delay", ms: 1000 }
    ]);
    expect(project.pinAssignments).toBeUndefined();
    expect(project.connections).toBeUndefined();
    expect(project.nets).toEqual([]);
    expect(boardPins(project)).toEqual([]);
  });

  it("locks the external LED to the canonical D8-resistor-LED-GND series path", () => {
    const project = starterProjects.externalLed;
    const led = component(project, "led");
    const resistor = component(project, "resistor");

    expect(project.components.map((item) => item.componentId)).toEqual(["led", "resistor"]);
    expect(led.pins).toMatchObject({ signal: 8, ground: "GND" });
    expect(resistor.pins).toMatchObject({ a: 8, b: "NC", resistance: 220 });
    expect(project.program).toEqual([
      { kind: "digital-write", componentId: led.id, value: "HIGH" },
      { kind: "delay", ms: 500 },
      { kind: "digital-write", componentId: led.id, value: "LOW" },
      { kind: "delay", ms: 500 }
    ]);
    expect(boardPins(project)).toEqual(["8", "GND"]);
    expectNet(project, "external-led-drive", [
      "board:arduino-uno:8",
      `component:${resistor.id}:a`
    ]);
    expectNet(project, "external-led-series", [
      `component:${resistor.id}:b`,
      `component:${led.id}:signal`
    ]);
    expectNet(project, "external-led-ground", [
      `component:${led.id}:ground`,
      "board:arduino-uno:GND"
    ]);
  });

  it("locks the active-low D2 button and protected D8 LED circuit", () => {
    const project = starterProjects.buttonLed;
    const button = component(project, "button");
    const led = component(project, "led");
    const resistor = component(project, "resistor");
    const buttonDefinition = components.find((candidate) => candidate.id === "button");

    expect(project.components.map((item) => item.componentId)).toEqual(["button", "led", "resistor"]);
    expect(button.pins).toMatchObject({ signal: 2, ground: "GND" });
    expect(led.pins).toMatchObject({ signal: 8, ground: "GND" });
    expect(resistor.pins).toMatchObject({ a: 8, b: "NC", resistance: 220 });
    expect(buttonDefinition?.boardPinDirections?.signal).toBe("input-pullup");
    expect(project.program).toEqual([
      { kind: "button-controls-led", buttonId: button.id, ledId: led.id }
    ]);
    expect(boardPins(project)).toEqual(["2", "8", "GND"]);
    expectNet(project, "button-input-net", [
      "board:arduino-uno:2",
      `component:${button.id}:signal`
    ]);
    expectNet(project, "button-led-drive", [
      "board:arduino-uno:8",
      `component:${resistor.id}:a`
    ]);
    expectNet(project, "button-led-series", [
      `component:${resistor.id}:b`,
      `component:${led.id}:signal`
    ]);
    expectNet(project, "button-ground-net", [
      "board:arduino-uno:GND",
      `component:${button.id}:ground`,
      `component:${led.id}:ground`
    ]);
  });

  it("locks the 10 kΩ potentiometer and small-servo wiring to A0, D9, shared 5V, and shared GND", () => {
    const project = starterProjects.servoKnob;
    const pot = component(project, "potentiometer");
    const servo = component(project, "servo");

    expect(project.components.map((item) => item.componentId)).toEqual(["potentiometer", "servo"]);
    expect(pot.pins).toMatchObject({ signal: "A0", power: "5V", ground: "GND" });
    expect(pot.values?.resistanceOhms).toBe(10_000);
    expect(servo.pins).toMatchObject({ signal: 9, power: "5V", ground: "GND" });
    expect(project.program).toEqual([
      { kind: "potentiometer-controls-servo", potentiometerId: pot.id, servoId: servo.id }
    ]);
    expect(boardPins(project)).toEqual(["5V", "9", "A0", "GND"]);
    expectNet(project, "servo-knob-wiper-net", [
      "board:arduino-uno:A0",
      `component:${pot.id}:signal`
    ]);
    expectNet(project, "servo-knob-signal-net", [
      "board:arduino-uno:9",
      `component:${servo.id}:signal`
    ]);
    expectNet(project, "servo-knob-power-net", [
      "board:arduino-uno:5V",
      `component:${pot.id}:power`,
      `component:${servo.id}:power`
    ]);
    expectNet(project, "servo-knob-ground-net", [
      "board:arduino-uno:GND",
      `component:${pot.id}:ground`,
      `component:${servo.id}:ground`
    ]);
  });

  it("locks HC-SR04 to 5V/GND with Trig D6, Echo D7, and a 250 ms distance_cm loop", () => {
    const project = starterProjects.ultrasonicDistance;
    const sensor = component(project, "ultrasonic-hcsr04");

    expect(project.components.map((item) => item.componentId)).toEqual(["ultrasonic-hcsr04"]);
    expect(sensor.pins).toMatchObject({ trigger: 6, echo: 7, power: "5V", ground: "GND" });
    expect(project.program).toEqual([
      { kind: "ultrasonic-serial", componentId: sensor.id, label: "distance_cm" },
      { kind: "delay", ms: 250 }
    ]);
    expect(boardPins(project)).toEqual(["5V", "6", "7", "GND"]);
    expectNet(project, "ultrasonic-trigger-net", [
      "board:arduino-uno:6",
      `component:${sensor.id}:trigger`
    ]);
    expectNet(project, "ultrasonic-echo-net", [
      "board:arduino-uno:7",
      `component:${sensor.id}:echo`
    ]);
    expectNet(project, "ultrasonic-power-net", [
      "board:arduino-uno:5V",
      `component:${sensor.id}:power`
    ]);
    expectNet(project, "ultrasonic-ground-net", [
      "board:arduino-uno:GND",
      `component:${sensor.id}:ground`
    ]);
  });

  it("locks Weather LCD to D4 plus the Uno I2C bus and shared power rails", () => {
    const project = starterProjects.dhtDisplay;
    const sensor = component(project, "dht22");
    const lcd = component(project, "lcd-1602-i2c");

    expect(sensor.pins).toMatchObject({ signal: 4, type: "DHT22", power: "5V", ground: "GND" });
    expect(sensor.values).toMatchObject({ temperatureC: 22, humidity: 45 });
    expect(lcd.pins).toMatchObject({ address: "0x27", columns: 16, rows: 2, sda: "A4", scl: "A5", power: "5V", ground: "GND" });
    expect(boardPins(project)).toEqual(["4", "5V", "A4", "A5", "GND"]);
    expectNet(project, "weather-dht-signal-net", [
      "board:arduino-uno:4",
      `component:${sensor.id}:signal`
    ]);
    expectNet(project, "weather-i2c-sda-net", [
      "board:arduino-uno:A4",
      `component:${lcd.id}:sda`
    ]);
    expectNet(project, "weather-i2c-scl-net", [
      "board:arduino-uno:A5",
      `component:${lcd.id}:scl`
    ]);
    expectNet(project, "weather-power-net", [
      "board:arduino-uno:5V",
      `component:${sensor.id}:power`,
      `component:${lcd.id}:power`
    ]);
    expectNet(project, "weather-ground-net", [
      "board:arduino-uno:GND",
      `component:${sensor.id}:ground`,
      `component:${lcd.id}:ground`
    ]);
  });

  it("locks NeoPixel Glow to D5 and explicit shared external-power rails", () => {
    const project = starterProjects.neopixelAnimation;
    const strip = component(project, "neopixel-strip");

    expect(strip.pins).toMatchObject({ signal: 5, count: 8, power: "5V", ground: "GND" });
    expect(boardPins(project)).toEqual(["5", "5V", "GND"]);
    expectNet(project, "neopixel-data-net", [
      "board:arduino-uno:5",
      `component:${strip.id}:signal`
    ]);
    expectNet(project, "neopixel-power-net", [
      "board:arduino-uno:5V",
      `component:${strip.id}:power`
    ]);
    expectNet(project, "neopixel-ground-net", [
      "board:arduino-uno:GND",
      `component:${strip.id}:ground`
    ]);
  });
});
