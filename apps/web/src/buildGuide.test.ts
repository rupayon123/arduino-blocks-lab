import { describe, expect, it } from "vitest";
import type { ProjectDocument } from "@abl/block-schema";
import { catalog, starterProjects } from "@abl/catalog";
import { createBuildGuide } from "./buildGuide";
import { isDesktopAppUrl } from "./desktopArduinoSetup";

describe("createBuildGuide", () => {
  it("keeps packaged desktop upload steps in-app while retaining hosted-web agent steps", () => {
    const desktopExperience = isDesktopAppUrl("abl://app/#workspace") ? "desktop" : "web";
    const desktopGuide = createBuildGuide(starterProjects.blink, catalog, {
      includeSketch: false,
      experience: desktopExperience
    });
    const webGuide = createBuildGuide(starterProjects.blink, catalog, {
      includeSketch: false,
      experience: "web"
    });

    expect(desktopGuide).not.toMatch(/npm|node\.?js|terminal|arduino_cli_path|install arduino cli|(?:start|run) (?:the )?(?:local |desktop )?agent/i);
    expect(desktopGuide).toContain("Arduino Blocks Lab starts its secure hardware helper automatically.");
    expect(webGuide).toContain("- Run the local Arduino Blocks Lab agent.");
  });

  it("exports board, parts, wiring, program flow, and sketch for a starter project", () => {
    const guide = createBuildGuide(starterProjects.servoKnob, catalog);

    expect(guide).toContain("# Servo Knob");
    expect(guide).toContain("- Arduino Uno (arduino:avr:uno)");
    expect(guide).toContain("- Potentiometer x1");
    expect(guide).toContain("- Servo x1");
    expect(guide).toContain("- Signal: middle pin -> A0");
    expect(guide).toContain("- Signal: orange/yellow wire -> D9");
    expect(guide).toContain("1. map knob value to servo angle");
    expect(guide).toContain("- Servo");
    expect(guide).toContain("```cpp");
    expect(guide).toContain("void loop()");
  });

  it("shows a no-library fallback for simple builds", () => {
    const guide = createBuildGuide(starterProjects.blink, catalog);

    expect(guide).toContain("## Libraries\n- No external libraries.");
    expect(guide).toContain("- Signal: long LED leg through 220 ohm resistor -> D13");
    expect(guide).toContain("- Code generation checks clear.");
  });

  it("includes library install names for display and sensor builds", () => {
    const guide = createBuildGuide(starterProjects.dhtDisplay, catalog, { includeSketch: false });

    expect(guide).toContain("- DHT sensor library");
    expect(guide).toContain("- LiquidCrystal I2C");
    expect(guide).not.toContain("```cpp");
  });

  it("includes the complete offline First Blink activity in the lesson export", () => {
    const guide = createBuildGuide({ ...starterProjects.blink, lessonId: "lesson-blink" }, catalog);
    expect(guide).toContain("### Watch Blink in Quick Preview");
    expect(guide).toContain("### Read the generated C++");
    expect(guide).toContain("### Save and reopen your work");
    expect(guide).toContain("### Measure D13 with compiled firmware");
    expect(guide).toContain("## Optional Physical Upload");
  });

  it("exports the Button Switch timing exercise with physical upload marked optional", () => {
    const guide = createBuildGuide({ ...starterProjects.buttonLed, lessonId: "lesson-button-led" }, catalog);
    expect(guide).toContain("## Simulator Activity");
    expect(guide).toContain("In Pin timing, select D2 and compare with D8.");
    expect(guide).toContain("2. Place Marker A on a D2 transition and Marker B on the following D8 transition.");
    expect(guide).toContain("### Teacher Notes");
    expect(guide).toContain("## Optional Physical Upload");
  });

  it("exports the library-backed Weather Readout as a simulator activity", () => {
    const guide = createBuildGuide({ ...starterProjects.dhtDisplay, lessonId: "lesson-weather" }, catalog);
    expect(guide).toContain("## Simulator Activity");
    expect(guide).toContain("### Compare the sensor and display");
    expect(guide).toContain("DHT sensor library @ 1.4.7");
    expect(guide).toContain("## Optional Physical Upload");
  });

  it("exports the timed Servo Knob experiment and its teacher notes before optional upload", () => {
    const guide = createBuildGuide({ ...starterProjects.servoKnob, lessonId: "lesson-servo-knob" }, catalog);
    expect(guide).toMatch(/### Measure when the sketch reads the knob[\s\S]*Set Target to 1023 and Delay to 250 ms[\s\S]*At 200 ms[\s\S]*At 300 ms[\s\S]*subtract 250,000 from its time_us[\s\S]*### Teacher Notes[\s\S]*about 215 µs[\s\S]*## Optional Physical Upload/);
  });

  it("exports a board-only PWM exercise without wiring or upload prompts", () => {
    const guide = createBuildGuide({ ...starterProjects.pwmDuty, lessonId: "lesson-pwm-duty" }, catalog);
    expect(guide).toContain("No external parts or wires are required");
    expect(guide).toContain("### Measure D9 and D10");
    expect(guide).not.toMatch(/No hardware yet|Wiring Checklist|Optional Physical Upload|Connect the Arduino/);
  });

  it("surfaces wiring diagnostics and code generation warnings", () => {
    const project: ProjectDocument = {
      schemaVersion: "1.0.0",
      name: "Broken Guide",
      boardId: "arduino-uno",
      components: [
        {
          id: "led_1",
          componentId: "led",
          label: "LED",
          pins: { signal: 99 }
        }
      ],
      program: [{ kind: "digital-write", componentId: "missing_led", value: "HIGH" }]
    };

    const guide = createBuildGuide(project, catalog);

    expect(guide).toContain("[ERROR] Pin not on board");
    expect(guide).toContain("[CODE] Missing component instance: missing_led");
  });
});
