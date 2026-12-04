import * as Blockly from "blockly/core";
import type { ProgramStep, ProjectDocument } from "@abl/block-schema";
import { catalog, starterProjects } from "@abl/catalog";
import { generateSketch } from "@abl/codegen";
import { describe, expect, it } from "vitest";
import { registerArduinoBlocks } from "./blocklyBlocks";
import { migrateProjectToCurrentVersion, parseStoredProjectResult, serializeProject } from "./projectStorage";
import { workspaceToProgram } from "./workspaceToProgram";

// Use each seed as the test name so a failure can be replayed with Vitest's -t.
const seeds = Array.from({ length: 32 }, (_, index) => `0x${(Math.imul(index + 1, 0x9e3779b9) >>> 0).toString(16)}`);
const pwmPins = [3, 5, 6, 9, 10, 11] as const;

function seededInteger(seed: number) {
  let state = seed;
  return (maximum: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * (maximum + 1));
  };
}

function connect(first: Blockly.Block, ...remaining: Blockly.Block[]) {
  let previous = first;
  for (const block of remaining) {
    previous.nextConnection!.connect(block.previousConnection!);
    previous = block;
  }
  return first;
}

function populateWorkspace(workspace: Blockly.Workspace, seed: number): ProgramStep[] {
  const integer = seededInteger(seed);
  const pwmPin = pwmPins[integer(pwmPins.length - 1)]!;
  const inputPin = integer(1) === 0 ? 2 : 4;
  const expected = integer(1) === 0 ? "LOW" : "HIGH";
  const repeatCount = integer(3) + 1;
  const pwmValues = [0, 1, 127, 254, 255, integer(255)];
  const pwm = pwmValues[integer(pwmValues.length - 1)]!;
  const waitValues = [0, 1, 250, 60000, integer(60000)];
  const milliseconds = waitValues[integer(waitValues.length - 1)]!;
  const microseconds = integer(99999) + 1;
  const messages = ['Ready & <waiting> "now"', "back\\slash", "sample"];
  const message = `${messages[integer(messages.length - 1)]} ${seed}`;
  const newline = integer(1) === 1;
  let blockIndex = 0;
  const block = (type: string, fields: Record<string, string | number>) => {
    const result = workspace.newBlock(type, `block-${++blockIndex}`);
    for (const [name, value] of Object.entries(fields)) result.setFieldValue(String(value), name);
    return result;
  };

  const conditional = block("abl_if_else_digital", { PIN: inputPin, EXPECTED: expected });
  const whenTrue = connect(
    block("abl_builtin_led_write", { STATE: "HIGH" }),
    block("abl_delay", { MS: milliseconds })
  );
  const whenFalse = connect(
    block("abl_builtin_led_write", { STATE: "LOW" }),
    block("abl_delay_microseconds", { MICROSECONDS: microseconds })
  );
  conditional.getInput("DO")!.connection!.connect(whenTrue.previousConnection!);
  conditional.getInput("ELSE")!.connection!.connect(whenFalse.previousConnection!);

  const repeat = block("abl_repeat", { COUNT: repeatCount });
  repeat.getInput("DO")!.connection!.connect(conditional.previousConnection!);
  connect(
    block("abl_pin_mode", { PIN: inputPin, MODE: "INPUT_PULLUP" }),
    block("abl_pin_mode", { PIN: pwmPin, MODE: "OUTPUT" }),
    block("abl_analog_write_pin", { PIN: pwmPin, VALUE: pwm }),
    repeat,
    block("abl_serial_print", { VALUE: message, NEWLINE: String(newline) })
  );

  return [
    { kind: "pin-mode", pin: inputPin, mode: "INPUT_PULLUP" },
    { kind: "pin-mode", pin: pwmPin, mode: "OUTPUT" },
    { kind: "analog-write", pin: pwmPin, value: pwm },
    {
      kind: "repeat",
      count: repeatCount,
      body: [{
        kind: "if-pin-else",
        pin: inputPin,
        expectedValue: expected,
        then: [{ kind: "digital-write", pin: 13, value: "HIGH" }, { kind: "delay", ms: milliseconds }],
        else: [{ kind: "digital-write", pin: 13, value: "LOW" }, { kind: "delay-microseconds", us: microseconds }]
      }]
    },
    { kind: "serial-print", value: message, newline }
  ];
}

function buildProject(program: ProgramStep[], blocksXml: string, seed: string): ProjectDocument {
  return migrateProjectToCurrentVersion({
    ...structuredClone(starterProjects.blink),
    name: `Seeded Uno ${seed}`,
    program,
    blocksXml
  });
}

describe("seeded Blockly project round trips", () => {
  registerArduinoBlocks();

  it.each(seeds)("preserves the project and Arduino sketch for seed %s", (seed) => {
    // The parser only needs Blockly's headless workspace methods.
    const original = new Blockly.Workspace() as unknown as Blockly.WorkspaceSvg;
    const reopened = new Blockly.Workspace() as unknown as Blockly.WorkspaceSvg;
    try {
      const expectedProgram = populateWorkspace(original, Number(seed));
      const components = starterProjects.blink.components;
      const program = workspaceToProgram(original, components);
      expect(program).toEqual(expectedProgram);
      const xml = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(original));
      const project = buildProject(program, xml, seed);
      const originalSketch = generateSketch(project, catalog);
      expect(originalSketch.warnings).toEqual([]);
      expect(generateSketch(project, catalog)).toEqual(originalSketch);

      const saved = serializeProject(project);
      const loaded = parseStoredProjectResult(saved);
      expect(loaded).toMatchObject({ status: "ok", warnings: [] });
      expect(loaded.project).toEqual(project);
      const restored = loaded.project!;
      expect(JSON.parse(serializeProject(restored))).toEqual(JSON.parse(saved));

      Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(restored.blocksXml!), reopened);
      expect(Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(reopened))).toBe(xml);
      const reopenedProgram = workspaceToProgram(reopened, restored.components);
      expect(reopenedProgram).toEqual(expectedProgram);
      expect(generateSketch({ ...restored, program: reopenedProgram }, catalog)).toEqual(originalSketch);
    } finally {
      reopened.dispose();
      original.dispose();
    }
  });
});
