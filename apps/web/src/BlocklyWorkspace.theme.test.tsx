// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const blocklyMocks = vi.hoisted(() => ({
  inject: vi.fn(),
  svgResize: vi.fn(),
  clearWorkspaceAndLoadFromXml: vi.fn()
}));

vi.mock("blockly", () => ({
  Blocks: {},
  Toolbox: class {},
  Theme: {
    defineTheme: (name: string, options: { name: string }) => ({ name: options.name ?? name })
  },
  Themes: { Zelos: {} },
  Xml: {
    clearWorkspaceAndLoadFromXml: blocklyMocks.clearWorkspaceAndLoadFromXml,
    domToText: () => '<xml xmlns="https://developers.google.com/blockly/xml"/>',
    workspaceToDom: () => document.createElement("xml")
  },
  inject: blocklyMocks.inject,
  registry: {
    DEFAULT: "default",
    Type: { TOOLBOX: "toolbox" },
    register: vi.fn()
  },
  svgResize: blocklyMocks.svgResize,
  utils: {
    xml: {
      textToDom: () => document.createElement("xml")
    }
  }
}));

vi.mock("@blockly/keyboard-navigation", () => ({
  KeyboardNavigation: class {
    static registerKeyboardNavigationStyles() {}
    static registerFlyoutCursor() {}
    dispose() {}
    toggleShortcutDialog() {}
  }
}));

vi.mock("./blocklyBlocks", () => ({
  registerArduinoBlocks: vi.fn(),
  setBlocklyComponentDefinitionProvider: vi.fn(),
  setBlocklyComponentProvider: vi.fn(),
  toolbox: { contents: [] }
}));

vi.mock("./workspaceToProgram", () => ({
  workspaceToProgram: () => []
}));

import BlocklyWorkspace from "./BlocklyWorkspace";

function createWorkspace() {
  const toolbox = { setVisible: vi.fn() };
  const svgGroup = document.createElement("div");
  return {
    addChangeListener: vi.fn(),
    centerOnBlock: vi.fn(),
    clear: vi.fn(),
    dispose: vi.fn(),
    getSvgGroup: () => svgGroup,
    getToolbox: () => toolbox,
    getTopBlocks: () => [],
    refreshToolboxSelection: vi.fn(),
    removeChangeListener: vi.fn(),
    setTheme: vi.fn(),
    toolbox
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    })
  });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    callback(0);
    return 1;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
  blocklyMocks.inject.mockReset();
  blocklyMocks.svgResize.mockReset();
  blocklyMocks.clearWorkspaceAndLoadFromXml.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("BlocklyWorkspace theme changes", () => {
  it("updates the live workspace theme without disposing and reinjecting the learner's program", () => {
    const workspace = createWorkspace();
    blocklyMocks.inject.mockReturnValue(workspace);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const sharedProps = {
      components: [],
      componentDefinitions: [],
      xml: "",
      reloadKey: "same-project",
      onChange: vi.fn()
    };

    act(() => root.render(<BlocklyWorkspace {...sharedProps} themePreference="light" />));
    expect(blocklyMocks.inject).toHaveBeenCalledTimes(1);
    expect(blocklyMocks.inject).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({
      media: new URL(`${import.meta.env.BASE_URL}blockly-media/`, document.baseURI).href
    }));
    workspace.toolbox.setVisible.mockClear();

    act(() => root.render(<BlocklyWorkspace {...sharedProps} themePreference="dark" />));

    expect(blocklyMocks.inject).toHaveBeenCalledTimes(1);
    expect(workspace.dispose).not.toHaveBeenCalled();
    expect(workspace.setTheme).toHaveBeenLastCalledWith(expect.objectContaining({ name: "ablDark" }));
    expect(workspace.toolbox.setVisible).toHaveBeenCalledWith(true);

    act(() => root.unmount());
  });
});
