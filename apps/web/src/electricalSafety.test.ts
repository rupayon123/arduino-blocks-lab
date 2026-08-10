import { describe, expect, it } from "vitest";
import type { CircuitNet, ProjectDocument } from "@abl/block-schema";
import { boards, components, starterProjects } from "@abl/catalog";
import { deleteCircuitComponent } from "./circuitDocument";
import { collectElectricalSafetyFindings } from "./electricalSafety";
import { parseStoredProject, serializeProject } from "./projectStorage";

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

describe("electrical safety coaching", () => {
  it("accepts the complete external LED and button golden circuits", () => {
    expect(blockingIds(starterProjects.externalLed)).toEqual([]);
    expect(blockingIds(starterProjects.buttonLed)).toEqual([]);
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

  it("detects resistor values outside the supported teaching range", () => {
    const project = clone(starterProjects.externalLed);
    const resistor = project.components.find((component) => component.componentId === "resistor")!;
    resistor.pins.resistance = 100;

    expect(blockingIds(project)).toContain(`led-resistor-range:${resistor.id}`);
  });

  it("validates potentiometer, servo, and HC-SR04 golden wiring after migration", () => {
    expect(blockingIds(migrated(starterProjects.servoKnob))).toEqual([]);
    expect(blockingIds(migrated(starterProjects.ultrasonicDistance))).toEqual([]);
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

  it("labels high-current servo assumptions instead of pretending to simulate them", () => {
    const project = migrated(starterProjects.servoKnob);
    const servo = project.components.find((component) => component.componentId === "servo")!;
    servo.configuration = { ...servo.configuration, highCurrent: true, currentMilliAmps: 900 };

    const item = findings(project).find((candidate) => candidate.id === `servo-current:${servo.id}`);
    expect(item).toMatchObject({ severity: "warning", fidelity: "teaching-rule" });
    expect(item?.message).toContain("does not electrically simulate");
  });
});
