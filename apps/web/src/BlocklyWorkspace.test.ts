import * as Blockly from "blockly/core";
import { describe, expect, it, vi } from "vitest";
import { registerArduinoBlocks } from "./blocklyBlocks";
import { appendProgramBlock, persistBlocklyWorkspaceState, sanitizeBlocklyXml } from "./BlocklyWorkspace";

function createEmptySvgWorkspace() {
  return new Blockly.Workspace() as unknown as Blockly.WorkspaceSvg;
}

describe("Blockly workspace recovery persistence", () => {
  it("persists a manual blank-workspace recovery even while programmatic loading is guarded", () => {
    const workspace = createEmptySvgWorkspace();
    const emptyXml = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(workspace));
    const onChange = vi.fn();

    const result = persistBlocklyWorkspaceState({
      workspace,
      components: [],
      previousXml: emptyXml,
      mounted: true,
      loading: true,
      explicitRecovery: true,
      onChange
    });

    expect(result).toEqual({ status: "persisted", blocksXml: emptyXml, program: [] });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith([], emptyXml);
    workspace.dispose();
  });

  it("turns invalid saved XML into an empty program and persists that repaired state", () => {
    const prepared = sanitizeBlocklyXml("<");
    const workspace = createEmptySvgWorkspace();
    const onChange = vi.fn();

    expect(prepared.warnings).toEqual(["Blockly XML is invalid. Loading a blank workspace instead."]);
    expect(Blockly.utils.xml.textToDom(prepared.xml).nodeName.toLowerCase()).toBe("xml");

    const result = persistBlocklyWorkspaceState({
      workspace,
      components: [],
      previousXml: "<",
      mounted: true,
      loading: true,
      explicitRecovery: prepared.warnings.length > 0,
      onChange
    });

    expect(result.status).toBe("persisted");
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]?.[0]).toEqual([]);
    expect(onChange.mock.calls[0]?.[1]).toMatch(/^<xml[^>]*><\/xml>$/);
    workspace.dispose();
  });

  it("continues to suppress normal Blockly events while the workspace is loading", () => {
    const workspace = createEmptySvgWorkspace();
    const onChange = vi.fn();

    const result = persistBlocklyWorkspaceState({
      workspace,
      components: [],
      previousXml: "",
      mounted: true,
      loading: true,
      onChange
    });

    expect(result).toEqual({ status: "guarded" });
    expect(onChange).not.toHaveBeenCalled();
    workspace.dispose();
  });
});

describe("adding blocks from search", () => {
  it("appends to the last top-level stack and leaves nested statements in place", () => {
    registerArduinoBlocks();
    const workspace = new Blockly.Workspace();
    try {
      const first = appendProgramBlock(workspace, "abl_repeat");
      const nested = workspace.newBlock("abl_delay");
      first.getInput("DO")!.connection!.connect(nested.previousConnection!);
      const second = appendProgramBlock(workspace, "abl_serial_print");
      const third = appendProgramBlock(workspace, "abl_delay");
      expect(workspace.getTopBlocks(true)).toEqual([first]);
      expect(first.getInputTargetBlock("DO")).toBe(nested);
      expect(first.getNextBlock()).toBe(second);
      expect(second.getNextBlock()).toBe(third);
    } finally {
      workspace.dispose();
    }
  });
});
