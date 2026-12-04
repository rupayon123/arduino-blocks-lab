import { describe, expect, it } from "vitest";
import type { CircuitNet, ProjectDocument } from "@abl/block-schema";
import { boards, catalog, components, starterProjects } from "@abl/catalog";
import { generateSketch } from "@abl/codegen";
import { addCircuitWire, deleteCircuitComponent, deleteCircuitWire, reconnectCircuitWire } from "./circuitDocument";
import { collectElectricalSafetyFindings, externalLedPaths, idealUnoVoltageDividers, dividerJunctionVoltage } from "./electricalSafety";
import { parseStoredProject, serializeProject } from "./projectStorage";
import { createCircuitRuntime } from "./circuitRuntime";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function migrated(project: ProjectDocument) {
  return parseStoredProject(serializeProject(project))!;
}

function findings(project: ProjectDocument) {
  const board = boards.find((candidate) => candidate.id === project.boardId);
  return collectElectricalSafetyFindings(project, board, components);
}

function blockingIds(project: ProjectDocument) {
  return findings(project)
    .filter((item) => item.severity !== "tip")
    .map((item) => item.id);
}

it("identifies a clean swap of the potentiometer supply wires", () => {
  const wired = starterProjects.servoKnob;
  const endpoints = wired.nets!.flatMap(net => net.endpoints);
  const ground = endpoints.find(endpoint => endpoint.id === "servo-knob-gnd")!;
  const power = endpoints.find(endpoint => endpoint.id === "servo-knob-5v")!;
  const first = reconnectCircuitWire(wired, "servo-knob-pot-power-wire", { fromEndpoint: ground });
  const reversed = reconnectCircuitWire(first, "servo-knob-pot-ground-wire", { fromEndpoint: power });
  const warnings = findings(reversed);
  expect(warnings.find(issue => issue.id.startsWith("pot-reversed-power:"))).toMatchObject({
    severity: "warning", repair: "Swap the potentiometer's 5V and GND outer-terminal wires."
  });
  expect(warnings.some(issue => issue.id.startsWith("pot-power:"))).toBe(false);
});

describe("electrical safety coaching", () => {
  it("does not require external wiring for the Uno built-in LED", () => {
    expect(blockingIds(migrated(starterProjects.blink))).toEqual([]);
  });

  it("accepts the complete external LED and button golden circuits", () => {
    expect(blockingIds(starterProjects.externalLed)).toEqual([]);
    expect(blockingIds(starterProjects.buttonLed)).toEqual([]);
  });

  it.each(["anode", "cathode"] as const)("requires a real series resistor on the %s side", (side) => {
    const original = starterProjects.externalLed;
    const endpoints = original.nets!.flatMap(net => net.endpoints);
    const endpoint = (id: string) => endpoints.find(candidate => candidate.id === `external-led-${id}`)!;
    const connect = (project: ProjectDocument, id: string, from: string, to: string) =>
      addCircuitWire(project, {
        netId: `test-net-${id}`,
        wireId: id,
        fromEndpoint: { ...endpoint(from), id: `${id}-from` },
        toEndpoint: { ...endpoint(to), id: `${id}-to` },
        color: "#ef4444"
      });
    let wired = original;
    if (side === "cathode") {
      for (const id of ["drive", "series", "ground"]) wired = deleteCircuitWire(wired, `external-led-wire-${id}`);
      wired = connect(wired, "drive-led", "d8", "anode");
      wired = connect(wired, "led-resistor", "cathode", "r-a");
      wired = connect(wired, "resistor-ground", "r-b", "gnd");
    }
    expect(blockingIds(wired)).toEqual([]);
    expect(externalLedPaths(wired)[0]).toMatchObject({ pin: "D8", currentModel: { resistanceOhms: 220 } });

    const bypassed = side === "anode"
      ? connect(wired, "resistor-bypass", "anode", "d8")
      : connect(wired, "resistor-bypass", "cathode", "gnd");
    const ledId = original.components.find(component => component.componentId === "led")!.id;
    expect(blockingIds(bypassed)).toContain(`missing-led-resistor:${ledId}`);
    expect(externalLedPaths(bypassed)[0]).toMatchObject({ pin: "D8", currentModel: undefined, issue: expect.any(String) });

    const repaired = deleteCircuitWire(bypassed, "resistor-bypass");
    expect(blockingIds(repaired)).toEqual([]);
    expect(externalLedPaths(repaired)[0]?.currentModel?.resistanceOhms).toBe(220);
    const reopened = migrated(repaired);
    expect(generateSketch(reopened, catalog).code).toBe(generateSketch(original, catalog).code);
    expect(createCircuitRuntime({ project: reopened, definitions: components }).step().pinOutputs?.["8"]).toBe("HIGH");
  });

  it("keeps the real upstream signal visible when the LED ground path is removed", () => {
    const original = starterProjects.externalLed;
    expect(externalLedPaths(original)[0]).toMatchObject({ pin: "D8", issue: undefined });
    expect(externalLedPaths(starterProjects.blink)).toEqual([]);

    const disconnected = { ...original, nets: original.nets?.filter((net) => net.id !== "external-led-ground") };
    expect(externalLedPaths(disconnected)[0]).toMatchObject({
      pin: "D8", issue: "Connect the LED cathode-side path to GND."
    });
  });

  it("detects every external LED failure with a concrete repair", () => {
    const baseline: ProjectDocument = clone(starterProjects.externalLed);
    const resistorId = baseline.components.find((component) => component.componentId === "resistor")!.id;
    const missingResistor = deleteCircuitComponent(baseline, resistorId);
    const reversed = clone(baseline);
    const seriesEndpoint = reversed.nets?.find((net) => net.id === "external-led-series")?.endpoints.find(
      (endpoint) => endpoint.kind === "component-pin" && endpoint.componentId !== resistorId
    );
    const groundEndpoint = reversed.nets?.find((net) => net.id === "external-led-ground")?.endpoints.find(
      (endpoint) => endpoint.kind === "component-pin"
    );
    if (seriesEndpoint?.kind === "component-pin") seriesEndpoint.pin = "ground";
    if (groundEndpoint?.kind === "component-pin") groundEndpoint.pin = "signal";

    const missingGround = clone(baseline);
    missingGround.nets = missingGround.nets?.filter((net) => net.id !== "external-led-ground");

    const directShort = clone(baseline);
    const shortNet: CircuitNet = {
      id: "short-net",
      endpoints: [
        { id: "short-d8", kind: "board-pin", boardId: "arduino-uno", pin: "8" },
        { id: "short-gnd", kind: "board-pin", boardId: "arduino-uno", pin: "GND" }
      ],
      wires: [{ id: "short-wire", fromEndpointId: "short-d8", toEndpointId: "short-gnd", color: "red", controlPoints: [] }]
    };
    directShort.nets = [...(directShort.nets ?? []), shortNet];

    const loose = clone(baseline);
    const drive = loose.nets?.find((net) => net.id === "external-led-drive")!;
    drive.endpoints.push({ id: "loose-probe", kind: "loose-end", x: 42, y: 24, label: "Red jumper" });
    drive.wires.push({ id: "loose-wire", fromEndpointId: drive.endpoints[0]!.id, toEndpointId: "loose-probe", color: "red", controlPoints: [] });

    expect(blockingIds(missingResistor).some((id) => id.startsWith("missing-led-resistor:"))).toBe(true);
    expect(blockingIds(reversed).some((id) => id.startsWith("reversed-led:"))).toBe(true);
    expect(blockingIds(missingGround).some((id) => id.startsWith("missing-led-ground:"))).toBe(true);
    expect(blockingIds(directShort)).toContain("direct-short:short-net");
    expect(blockingIds(loose)).toContain("loose-end:loose-probe");

    for (const project of [missingResistor, reversed, missingGround, directShort, loose]) {
      for (const item of findings(project).filter((candidate) => candidate.severity !== "tip")) {
        expect(item.repair.length).toBeGreaterThan(12);
        expect(item.message).toContain("Repair:");
        expect(item.fidelity).toBe("teaching-rule");
      }
    }
  });

  it("does not connect an open LED terminal through an open resistor terminal", () => {
    const original = starterProjects.externalLed;
    const disconnected = { ...original, nets: original.nets?.filter((net) => net.id !== "external-led-series") };
    expect(externalLedPaths(disconnected)[0]).toMatchObject({
      pin: undefined, issue: "Connect the LED anode-side path to one Arduino output."
    });
  });

  it("detects resistor values outside the supported teaching range", () => {
    const project = clone(starterProjects.externalLed);
    const resistor = project.components.find((component) => component.componentId === "resistor")!;
    resistor.pins.resistance = 100;

    expect(blockingIds(project)).toContain(`led-resistor-range:${resistor.id}`);
  });

  it("validates potentiometer, servo, and HC-SR04 golden wiring after migration", () => {
    expect(blockingIds(migrated(starterProjects.servoKnob))).toEqual([]);
    expect(blockingIds(migrated(starterProjects.ultrasonicDistance))).toEqual([]);
    expect(blockingIds(migrated(starterProjects.dhtDisplay))).toEqual([]);
    expect(blockingIds(migrated(starterProjects.neopixelAnimation))).toEqual([]);
  });

  it("detects a floating potentiometer wiper and swapped ultrasonic signals", () => {
    const servoProject = migrated(starterProjects.servoKnob);
    const pot = servoProject.components.find((component) => component.componentId === "potentiometer")!;
    servoProject.nets = servoProject.nets?.filter((net) =>
      !net.endpoints.some((endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === pot.id && endpoint.pin === "signal")
    );
    expect(blockingIds(servoProject)).toContain(`pot-wiper:${pot.id}`);

    const distance = migrated(starterProjects.ultrasonicDistance);
    const sensor = distance.components.find((component) => component.componentId === "ultrasonic-hcsr04")!;
    const trigger = distance.nets?.find((net) =>
      net.endpoints.some((endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === sensor.id && endpoint.pin === "trigger")
    );
    const echo = distance.nets?.find((net) =>
      net.endpoints.some((endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === sensor.id && endpoint.pin === "echo")
    );
    const triggerBoard = trigger?.endpoints.find((endpoint) => endpoint.kind === "board-pin");
    const echoBoard = echo?.endpoints.find((endpoint) => endpoint.kind === "board-pin");
    if (triggerBoard?.kind === "board-pin") triggerBoard.pin = String(sensor.pins.echo);
    if (echoBoard?.kind === "board-pin") echoBoard.pin = String(sensor.pins.trigger);

    expect(blockingIds(distance)).toContain(`ultrasonic-swapped:${sensor.id}`);
  });

  it("requires the HC-SR04 VCC terminal to use the regulated 5V output", () => {
    const project = migrated(starterProjects.ultrasonicDistance);
    const sensor = project.components.find((component) => component.componentId === "ultrasonic-hcsr04")!;
    const power = project.nets?.find((net) =>
      net.endpoints.some(
        (endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === sensor.id && endpoint.pin === "power"
      )
    );
    const boardPower = power?.endpoints.find((endpoint) => endpoint.kind === "board-pin");
    if (boardPower?.kind === "board-pin") boardPower.pin = "VIN";

    expect(findings(project).find((item) => item.id === `ultrasonic-power:${sensor.id}`)).toMatchObject({
      severity: "error"
    });
  });

  it("requires potentiometer and servo power terminals to use regulated 5V", () => {
    const project = migrated(starterProjects.servoKnob);
    for (const componentId of ["potentiometer", "servo"]) {
      const component = project.components.find((candidate) => candidate.componentId === componentId)!;
      const power = project.nets?.find((net) =>
        net.endpoints.some(
          (endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === component.id && endpoint.pin === "power"
        )
      );
      const boardPower = power?.endpoints.find((endpoint) => endpoint.kind === "board-pin");
      if (boardPower?.kind === "board-pin") boardPower.pin = "VIN";
    }

    const ids = blockingIds(project);
    const pot = project.components.find((component) => component.componentId === "potentiometer")!;
    const servo = project.components.find((component) => component.componentId === "servo")!;
    expect(ids).toContain(`pot-power:${pot.id}`);
    expect(ids).toContain(`servo-power:${servo.id}`);
  });

  it("validates declared 5V and ground terminals for other supported parts", () => {
    const weather = migrated(starterProjects.dhtDisplay);
    const power = weather.nets?.find((net) => net.id === "weather-power-net");
    const boardPower = power?.endpoints.find((endpoint) => endpoint.kind === "board-pin");
    if (boardPower?.kind === "board-pin") boardPower.pin = "VIN";

    const weatherIds = blockingIds(weather);
    for (const component of weather.components) {
      expect(weatherIds).toContain(`component-power:${component.id}:power`);
    }

    const neopixel = migrated(starterProjects.neopixelAnimation);
    const strip = neopixel.components.find((component) => component.componentId === "neopixel-strip")!;
    neopixel.nets = neopixel.nets?.filter((net) => net.id !== "neopixel-ground-net");
    expect(blockingIds(neopixel)).toContain(`component-ground:${strip.id}:ground`);
  });

  it("does not let an editable component pin redefine its supported supply voltage", () => {
    const project = migrated(starterProjects.dhtDisplay);
    const sensor = project.components.find((component) => component.componentId === "dht22")!;
    sensor.pins.power = "3V3";
    const power = project.nets?.find((net) =>
      net.endpoints.some(
        (endpoint) => endpoint.kind === "component-pin" && endpoint.componentId === sensor.id && endpoint.pin === "power"
      )
    );
    const boardPower = power?.endpoints.find((endpoint) => endpoint.kind === "board-pin");
    if (boardPower?.kind === "board-pin") boardPower.pin = "3V3";

    expect(blockingIds(project)).toContain(`component-power:${sensor.id}:power`);
  });

  it("blocks direct connections between incompatible Arduino power rails", () => {
    for (const otherPin of ["3V3", "VIN", "VCC"]) {
      const project = clone(starterProjects.externalLed);
      const conflictingPowerNet: CircuitNet = {
        id: `conflicting-power-net-${otherPin}`,
        endpoints: [
          { id: "power-5v", kind: "board-pin", boardId: "arduino-uno", pin: "5V" },
          { id: "power-other", kind: "board-pin", boardId: "arduino-uno", pin: otherPin }
        ],
        wires: [{ id: "power-short", fromEndpointId: "power-5v", toEndpointId: "power-other", color: "red", controlPoints: [] }]
      };
      project.nets = [...(project.nets ?? []), conflictingPowerNet];

      expect(findings(project).find((item) => item.id === `power-rail-conflict:${conflictingPowerNet.id}`)).toMatchObject({
        severity: "error",
        netIds: [conflictingPowerNet.id],
        wireIds: ["power-short"]
      });
    }
  });

  it("flags a supply rail connected to a pin that can become an output", () => {
    const project = clone(starterProjects.blink);
    const supplyNet: CircuitNet = {
      id: "a0-supply",
      endpoints: [
        { id: "supply-5v", kind: "board-pin", boardId: "arduino-uno", pin: "5V" },
        { id: "supply-a0", kind: "board-pin", boardId: "arduino-uno", pin: "A0" }
      ],
      wires: [{ id: "supply-wire", fromEndpointId: "supply-5v", toEndpointId: "supply-a0", color: "red", controlPoints: [] }]
    };
    project.nets = [...(project.nets ?? []), supplyNet];
    project.program = [{ kind: "pin-mode", pin: "A0", mode: "INPUT" }];
    expect(blockingIds(project)).not.toContain("output-to-supply:a0-supply");

    project.program.push({
      kind: "if-pin-else", pin: 2, expectedValue: "HIGH", then: [],
      else: [{ kind: "repeat", count: 1, body: [{ kind: "pin-mode", pin: 14, mode: "OUTPUT" }] }]
    });
    expect(findings(project).find((item) => item.id === "output-to-supply:a0-supply")).toMatchObject({
      severity: "error",
      netIds: ["a0-supply"],
      wireIds: ["supply-wire"]
    });

    project.program = [];
    const gpio = supplyNet.endpoints[1];
    if (gpio?.kind === "board-pin") gpio.pin = "D13";
    expect(blockingIds(project)).toContain("output-to-supply:a0-supply");
  });

  it("labels high-current servo assumptions instead of pretending to simulate them", () => {
    const project = migrated(starterProjects.servoKnob);
    const servo = project.components.find((component) => component.componentId === "servo")!;
    servo.configuration = { ...servo.configuration, highCurrent: true, currentMilliAmps: 900 };

    const item = findings(project).find((candidate) => candidate.id === `servo-current:${servo.id}`);
    expect(item).toMatchObject({ severity: "warning", fidelity: "teaching-rule" });
    expect(item?.message).toContain("does not electrically simulate");
  });
});


describe("ideal Uno divider inputs", () => {
  it("derives the junction voltage from a saved and reopened circuit", () => {
    const project = migrated(starterProjects.voltageDivider);
    expect(idealUnoVoltageDividers(project)).toEqual([{ pin: "A0", supplyVolts: 5, upperOhms: 10_000, lowerOhms: 10_000 }]);
    project.components[1]!.configuration!.resistance = 20_000;
    expect(dividerJunctionVoltage(idealUnoVoltageDividers(project)[0]!)).toBeCloseTo(10 / 3, 12);
  });

  it("does not drive an open or loaded junction, or a circuit with conflicting rails", () => {
    const original = starterProjects.voltageDivider;
    const open = deleteCircuitWire(original, "divider-return-wire");
    expect(idealUnoVoltageDividers(open).length).toBe(0);
    const loaded = clone(original);
    loaded.nets!.find(({ id }) => id === "divider-junction")!.endpoints.push({
      id: "loading-input", kind: "component-pin", componentId: "third-load", pin: "signal",
    });
    expect(idealUnoVoltageDividers(loaded).length).toBe(0);
    const invalid = clone(original);
    invalid.nets!.find(({ id }) => id === "divider-supply")!.endpoints.push({
      id: "conflicting-rail", kind: "board-pin", boardId: "arduino-uno", pin: "GND",
    });
    expect(idealUnoVoltageDividers(invalid).length).toBe(0);
  });
});
