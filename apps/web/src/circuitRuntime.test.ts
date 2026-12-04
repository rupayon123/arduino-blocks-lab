import { describe, expect, it } from "vitest";
import type { ProgramStep, ProjectDocument } from "@abl/block-schema";
import { catalog, starterProjects } from "@abl/catalog";
import { createCircuitRuntime } from "./circuitRuntime";
import { deleteCircuitWire } from "./circuitDocument";

function createRuntimeFromProject(project: ProjectDocument) {
  return createCircuitRuntime({
    project: {
      components: project.components,
      program: project.program,
      pinAssignments: project.pinAssignments,
      connections: project.connections
    },
    definitions: catalog.components
  });
}

describe("circuit runtime", () => {
  it("uses each tone block's pitch and clears a timed tone during the following wait", () => {
    const project = starterProjects.toneTiming;
    const buzzer = project.components.find(part => part.componentId === "buzzer")!;
    const runtime = createCircuitRuntime({ project, definitions: catalog.components });
    const read = (operations: number, milliseconds?: number) =>
      runtime.run(operations, milliseconds).componentState[buzzer.id]?.TONEFREQUENCY;
    expect(read(10, 499)).toBe(440);
    expect(read(10, 1)).toBe(0);
    expect(read(10, 250)).toBe(880);
  });

  it.each(["tone-signal-wire", "tone-ground-wire"])("keeps the preview buzzer silent with %s open", wire => {
    const project = deleteCircuitWire(starterProjects.toneTiming, wire);
    const buzzer = project.components.find(part => part.componentId === "buzzer")!;
    const runtime = createCircuitRuntime({ project, definitions: catalog.components });
    const result = runtime.run(10, 100);
    expect(result.componentState[buzzer.id]?.TONEFREQUENCY).toBeUndefined();
    expect(result.serialLog).toContain(`tone ${buzzer.id}: 440Hz for 500ms`);
  });

  it("keeps a zero-duration tone until Stop tone and clears saved tone output on Reset", () => {
    const starter = starterProjects.toneTiming;
    const { id } = starter.components[0]!;
    const program: ProgramStep[] = [
      { kind: "tone", componentId: id, frequency: 880, duration: 0 },
      { kind: "delay", ms: 1_000 },
      { kind: "tone-stop", componentId: id },
      { kind: "delay", ms: 100 }
    ];
    const runtime = createCircuitRuntime({ project: { ...starter, program }, definitions: catalog.components });
    expect(runtime.run(10, 999).componentState[id]?.TONEFREQUENCY).toBe(880);
    const savedState = runtime.getPersistedState();
    expect(runtime.run(10, 1).componentState[id]?.TONEFREQUENCY).toBe(0);
    runtime.reset(savedState);
    expect(runtime.getSnapshot().componentState[id]?.TONEFREQUENCY).toBeUndefined();
  });

  it("executes blink-style digital writes and delay timing", () => {
    const blinkLedId = starterProjects.blink.components[0]?.id;
    const project = {
      ...starterProjects.blink,
      program: [
        { kind: "digital-write", componentId: blinkLedId, value: "HIGH" },
        { kind: "delay", ms: 1 },
        { kind: "digital-write", componentId: blinkLedId, value: "LOW" },
        { kind: "delay", ms: 1 }
      ] as ProgramStep[]
    };

    const runtime = createRuntimeFromProject(project);
    const afterTwoOperations = runtime.run(2);

    expect(afterTwoOperations.pinValues["13"]).toBe("HIGH");
    expect(afterTwoOperations.stepIndex).toBe(2);

    const afterTwoMore = runtime.run(2);
    expect(afterTwoMore.pinValues["13"]).toBe("LOW");
    expect(afterTwoMore.serialLog.join("\n")).toContain("digital 13 = LOW");
  });

  it("consumes delay in wall-clock chunks so long waits keep advancing", () => {
    const blinkLedId = starterProjects.blink.components[0]?.id;
    const project = {
      ...starterProjects.blink,
      program: [
        { kind: "digital-write", componentId: blinkLedId, value: "HIGH" },
        { kind: "delay", ms: 1000 },
        { kind: "digital-write", componentId: blinkLedId, value: "LOW" }
      ] as ProgramStep[]
    };

    const runtime = createRuntimeFromProject(project);
    const oneTick = runtime.run(10, 180);
    expect(oneTick.stepIndex).toBeGreaterThanOrEqual(2);
    expect(oneTick.pinValues["13"]).toBe("HIGH");
    expect(oneTick.delayRemainingMs).toBeLessThan(1000);
    expect(oneTick.delayRemainingMs).toBeGreaterThan(700);

    const secondTick = runtime.run(10, 180);
    expect(secondTick.stepIndex).toBeGreaterThanOrEqual(3);
    expect(secondTick.pinValues["13"]).toBe("HIGH");
    expect(secondTick.delayRemainingMs).toBeLessThan(oneTick.delayRemainingMs ?? Infinity);

    const fullTick = runtime.run(20, 1200);
    expect(fullTick.halted).toBeUndefined();
    expect(fullTick.serialLog.join("\n")).toContain("digital 13 = LOW");
  });

  it("maps component pins to board pins for behavior blocks", () => {
    const runtime = createRuntimeFromProject(starterProjects.servoKnob);
    const servoId = starterProjects.servoKnob.components[1]?.id;

    runtime.setInput("A0", 1023);
    runtime.step();

    const snapshot = runtime.getSnapshot();
    expect(snapshot.componentState[servoId ?? ""]).toMatchObject({ ANGLE: 180 });
    expect(snapshot.pinValues["9"]).toBe(180);
    expect(snapshot.pinValues["A0"]).toBe(1023);
    expect(snapshot.serialLog.join("\n")).toContain("servo");
  });

  it("does not reuse a saved ADC value after the knob wire opens", () => {
    const project = deleteCircuitWire(starterProjects.servoKnob, "servo-knob-wiper-wire");
    const runtime = createCircuitRuntime({
      project,
      definitions: catalog.components,
      initialState: { pinValues: { A0: 1023 }, running: false }
    });

    runtime.step();

    expect(runtime.getSnapshot().pinValues).toMatchObject({ "9": 0 });
    expect(runtime.getSnapshot().pinValues).not.toHaveProperty("A0");
  });

  it("drives button-controlled LED behavior from input pin values", () => {
    const runtime = createRuntimeFromProject(starterProjects.buttonLed);
    const ledId = starterProjects.buttonLed.components[1]?.id;

    runtime.setInput("2", "LOW");
    runtime.step();

    const pressedSnapshot = runtime.getSnapshot();
    expect(pressedSnapshot.serialLog.join("\n")).toContain("pressed");
    expect(pressedSnapshot.componentState[ledId ?? ""]).toMatchObject({ VALUE: "HIGH" });
    expect(pressedSnapshot.pinValues["8"]).toBe("HIGH");

    runtime.setInput("2", "HIGH");
    runtime.run(3);
    const releasedSnapshot = runtime.getSnapshot();
    expect(releasedSnapshot.serialLog.join("\n")).toContain("released");
    expect(releasedSnapshot.componentState[ledId ?? ""]).toMatchObject({ VALUE: "LOW" });
    expect(releasedSnapshot.pinValues["8"]).toBe("LOW");
  });

  it("uses one pin key when a Quick Preview session inherits firmware pin names", () => {
    const runtime = createCircuitRuntime({
      project: starterProjects.buttonLed,
      definitions: catalog.components,
      initialState: { pinValues: { D2: "HIGH", D8: "LOW", "8": "HIGH", A0: 256 }, running: false }
    });

    expect(runtime.getSnapshot().pinValues).toEqual({ "2": "HIGH", "8": "HIGH", A0: 256 });
    runtime.step();
    expect(runtime.getSnapshot().pinValues).toEqual({ "2": "HIGH", "8": "LOW", A0: 256 });
  });

  it("reads the internal pull-up after removing the button signal wire", () => {
    const project = deleteCircuitWire(starterProjects.buttonLed, "button-input-wire");
    const runtime = createRuntimeFromProject(project);

    runtime.step();

    const snapshot = runtime.getSnapshot();
    expect(snapshot.serialLog.join("\n")).toContain("released");
    expect(snapshot.pinValues["8"]).toBe("LOW");
    expect(snapshot.pinValues).not.toHaveProperty("NC");
  });

  it("allows multiple components to share power rails without a false shared-signal warning", () => {
    const snapshot = createRuntimeFromProject(starterProjects.buttonLed).getSnapshot();

    expect(snapshot.warnings).not.toContain("Board pin GND is connected by multiple signals.");
  });

  it.each(["weather-dht-ground-wire", "weather-dht-signal-wire"])("reports a DHT read failure in Quick Preview with %s open", (wire) => {
    const project = deleteCircuitWire(starterProjects.dhtDisplay, wire);
    const runtime = createCircuitRuntime({ project, definitions: catalog.components });
    const serial = runtime.run(15, 100).serialLog.join("\n");

    expect(serial).toContain("no sensor response");
    expect(serial).not.toContain("_humidity:");
  });

  it.each(["ultrasonic-power-wire", "ultrasonic-trigger-wire", "ultrasonic-echo-wire"])("reports no echo in Quick Preview with %s open", (wire) => {
    const project = deleteCircuitWire(starterProjects.ultrasonicDistance, wire);
    const runtime = createCircuitRuntime({ project, definitions: catalog.components });
    const snapshot = runtime.step();

    expect(snapshot.serialLog).toEqual(["distance_cm: no echo"]);
  });

  it("keeps DHT serial readings but clears stale LCD output when an LCD wire is open", () => {
    const project = deleteCircuitWire(starterProjects.dhtDisplay, "weather-lcd-ground-wire");
    const display = project.components.find((component) => component.componentId === "lcd-1602-i2c")!;
    const runtime = createCircuitRuntime({ project, definitions: catalog.components,
      initialState: { componentState: { [display.id]: { lastText: "Old text" } } }
    });
    const snapshot = runtime.run(15, 100);
    expect(snapshot.serialLog.join("\n")).toContain("_humidity:");
    expect(snapshot.componentState[display.id]?.LASTTEXT).toBeUndefined();
    expect(snapshot.componentState[display.id]?.lastText).toBeUndefined();
  });

  it.each(["neopixel-power-wire", "neopixel-data-wire"])("keeps the NeoPixel instruction on D5 with %s open", (wire) => {
    const project = deleteCircuitWire(starterProjects.neopixelAnimation, wire);
    const strip = project.components[0]!;
    const runtime = createCircuitRuntime({ project, definitions: catalog.components,
      initialState: { componentState: { [strip.id]: { NEOPIXEL: "rgb(255, 20, 20)" } } }
    });
    const snapshot = runtime.step();

    expect(snapshot.pinValues["5"]).toBe("rgb(24, 160, 120)");
    expect(snapshot.componentState[strip.id]).not.toHaveProperty("NEOPIXEL");
  });

  it.each([
    "servo-knob-servo-power-wire", "servo-knob-servo-ground-wire", "servo-knob-signal-wire"
  ])("keeps sending commands on D9 when %s is open", (wire) => {
    const project = deleteCircuitWire(starterProjects.servoKnob, wire);
    const servo = project.components.find((component) => component.componentId === "servo")!;
    const runtime = createCircuitRuntime({
      project, definitions: catalog.components,
      initialState: { componentState: { [servo.id]: { ANGLE: 77, pulseWidthUs: 1200 } } }
    });
    runtime.setInput("A0", 1023);
    const snapshot = runtime.step();

    expect(snapshot.pinValues["9"]).toBe(180);
    expect(snapshot.componentState[servo.id]).not.toHaveProperty("ANGLE");
    expect(snapshot.componentState[servo.id]).not.toHaveProperty("pulseWidthUs");
  });

  it("records unsupported blocks but keeps moving", () => {
    const unsupportedProject = {
      ...starterProjects.blink,
      program: [
        { kind: "bad-kind", pin: "13", value: "HIGH" } as unknown as ProgramStep,
        ...starterProjects.blink.program
      ]
    };

    const runtime = createRuntimeFromProject(unsupportedProject);
    const snapshot = runtime.run(3);

    expect(snapshot.warnings).toEqual(expect.arrayContaining([expect.stringContaining("Unsupported") ]));
    expect(snapshot.serialLog).toEqual(expect.arrayContaining(["digital 13 = HIGH"]));
  });

  it("loops program blocks continuously instead of stopping after one cycle", () => {
    const runtime = createRuntimeFromProject({
      ...starterProjects.blink,
      program: [
        { kind: "digital-write", componentId: starterProjects.blink.components[0]?.id, value: "HIGH" },
        { kind: "digital-write", componentId: starterProjects.blink.components[0]?.id, value: "LOW" }
      ] as ProgramStep[]
    });

    const first = runtime.run(1);
    const second = runtime.run(1);
    const third = runtime.run(1);

    expect(first.pinValues["13"]).toBe("HIGH");
    expect(second.pinValues["13"]).toBe("LOW");
    expect(third.pinValues["13"]).toBe("HIGH");
    expect(first.halted).toBeUndefined();
    expect(second.halted).toBeUndefined();
    expect(third.halted).toBeUndefined();
  });

  it("halts while-pin loops that get stuck and adds safety warnings", () => {
    const project = {
      ...starterProjects.blink,
      program: [
        {
          kind: "while-pin",
          pin: "2",
          expectedValue: "HIGH",
          body: [{ kind: "digital-write", pin: "13", value: "HIGH" }]
        },
        { kind: "digital-write", pin: "13", value: "LOW" }
      ] as ProgramStep[]
    };

    const runtime = createRuntimeFromProject(project);
    runtime.setInput("2", "HIGH");
    const snapshot = runtime.run(600);

    expect(snapshot.halted).toBe("blocked");
    expect(snapshot.warnings).toEqual(expect.arrayContaining(["while-pin reached safety limit and was stopped."]));
    expect(snapshot.pinValues["13"]).toBe("HIGH");
  });

  it("simulates DC motor direction and speed", () => {
    const project: ProjectDocument = {
      schemaVersion: "1.0.0",
      name: "Motor",
      boardId: "arduino-uno",
      components: [
        {
          id: "motor_1",
          componentId: "dc-motor-driver",
          label: "Motor",
          pins: { in1: 5, in2: 6, enable: 3 }
        }
      ],
      program: [{ kind: "dc-motor-write", componentId: "motor_1", direction: "reverse", speed: 210 }]
    };

    const runtime = createRuntimeFromProject(project);
    const snapshot = runtime.step();

    expect(snapshot.pinValues["5"]).toBe("LOW");
    expect(snapshot.pinValues["6"]).toBe("HIGH");
    expect(snapshot.pinValues["3"]).toBe(210);
    expect(snapshot.componentState.motor_1).toMatchObject({ DIRECTION: "reverse", SPEED: 210 });
    expect(snapshot.serialLog.join("\n")).toContain("motor_1: reverse 210");
  });

  it("simulates joystick serial readings from virtual pin inputs", () => {
    const project: ProjectDocument = {
      schemaVersion: "1.0.0",
      name: "Joystick",
      boardId: "arduino-uno",
      components: [
        {
          id: "joystick_1",
          componentId: "joystick",
          label: "Joystick",
          pins: { x: "A2", y: "A3", button: 12 }
        }
      ],
      program: [{ kind: "joystick-serial", componentId: "joystick_1" }]
    };

    const runtime = createRuntimeFromProject(project);
    runtime.setInput("A2", 800);
    runtime.setInput("A3", 250);
    runtime.setInput("12", "LOW");
    const snapshot = runtime.step();

    expect(snapshot.componentState.joystick_1).toMatchObject({ X: 800, Y: 250, BUTTON: "LOW" });
    expect(snapshot.serialLog.join("\n")).toContain("joystick_1: x 800 y 250 button LOW");
  });

  it("uses the live HC-SR04 target distance for every Quick Preview reading", () => {
    const sensorId = starterProjects.ultrasonicDistance.components[0]!.id;
    const runtime = createRuntimeFromProject({
      ...starterProjects.ultrasonicDistance,
      program: [{ kind: "ultrasonic-serial", componentId: sensorId, label: "distance_cm" }]
    });

    runtime.setComponentState(sensorId, "targetDistanceCm", 20);
    runtime.step();
    runtime.setComponentState(sensorId, "targetDistanceCm", 200);
    const snapshot = runtime.step();

    expect(snapshot.serialLog.slice(-2)).toEqual(["distance_cm: 20", "distance_cm: 200"]);
    expect(snapshot.componentState[sensorId]).toMatchObject({ DISTANCECM: 200, TARGETDISTANCECM: 200 });
  });
});
