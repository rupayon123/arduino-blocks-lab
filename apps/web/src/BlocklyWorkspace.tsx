import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import * as Blockly from "blockly";
import { KeyboardNavigation } from "@blockly/keyboard-navigation";
import { Keyboard, Maximize, Minus, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import type { ComponentDefinition, ComponentInstance, ProgramStep } from "@abl/block-schema";
import { registerArduinoBlocks, setBlocklyComponentDefinitionProvider, setBlocklyComponentProvider, toolbox } from "./blocklyBlocks";
import { workspaceToProgram } from "./workspaceToProgram";
import type { ThemePreference } from "./theme";

import BlockFinder from "./BlockFinder";
import "./blockEditor.css";

type BlocklyWorkspaceSnapshot = { program: ProgramStep[]; blocksXml: string };

export type BlocklyWorkspaceHandle = {
  focusEditor: () => boolean;
  syncPendingEdits: () => BlocklyWorkspaceSnapshot | null | undefined;
};

type Props = {
  ref?: Ref<BlocklyWorkspaceHandle>;
  components: ComponentInstance[];
  componentDefinitions: ComponentDefinition[];
  xml: string;
  reloadKey: string;
  themePreference: ThemePreference;
  onChange: (program: ProgramStep[], blocksXml: string) => void;
};

const lightBlocklyTheme = Blockly.Theme.defineTheme("ablLight", {
  name: "ablLight",
  base: Blockly.Themes.Zelos,
  componentStyles: {
    workspaceBackgroundColour: "#fbfdff",
    toolboxBackgroundColour: "#fffefd",
    toolboxForegroundColour: "#193142",
    flyoutBackgroundColour: "#fffefd",
    flyoutForegroundColour: "#193142",
    scrollbarColour: "#8ad9ff",
    insertionMarkerColour: "#14a8e0",
    insertionMarkerOpacity: 0.36,
    cursorColour: "#1179ba",
    selectedGlowColour: "#14a8e0"
  }
});

const darkBlocklyTheme = Blockly.Theme.defineTheme("ablDark", {
  name: "ablDark",
  base: Blockly.Themes.Zelos,
  componentStyles: {
    workspaceBackgroundColour: "#0c1c2b",
    toolboxBackgroundColour: "#102133",
    toolboxForegroundColour: "#eef9ff",
    flyoutBackgroundColour: "#14283b",
    flyoutForegroundColour: "#eef9ff",
    flyoutOpacity: 1,
    scrollbarColour: "#46c7f4",
    insertionMarkerColour: "#8ad9ff",
    insertionMarkerOpacity: 0.42,
    cursorColour: "#ffd56b",
    selectedGlowColour: "#8ad9ff"
  }
});

const emptyBlocklyXml = "<xml xmlns=\"https://developers.google.com/blockly/xml\"/>";
const visibleStackPosition = { x: "540", y: "56" };
const compactBlocklyQuery = "(max-width: 640px)";
let keyboardNavigationRegistered = false;

class NavigationDeferringToolbox extends Blockly.Toolbox {
  protected override onKeyDown_(_event: KeyboardEvent) {
    // KeyboardNavigation owns toolbox keystrokes while navigation mode is active.
  }
}

function registerKeyboardNavigation() {
  if (keyboardNavigationRegistered) return;
  KeyboardNavigation.registerKeyboardNavigationStyles();
  KeyboardNavigation.registerFlyoutCursor();
  // keyboard-navigation 3.0.5's static helper recursively calls itself. This
  // is the equivalent documented toolbox registration without that bug.
  Blockly.registry.register(
    Blockly.registry.Type.TOOLBOX,
    Blockly.registry.DEFAULT,
    NavigationDeferringToolbox,
    true
  );
  keyboardNavigationRegistered = true;
}

function compactBlocklyViewport() {
  return typeof window !== "undefined" && window.matchMedia(compactBlocklyQuery).matches;
}

function getKnownBlockTypes() {
  return new Set(
    Object.keys(Blockly.Blocks)
      .map((type) => ({
        type,
        spec: Blockly.Blocks[type]
      }))
      .filter((entry) => typeof entry.spec?.init === "function")
      .map((entry) => entry.type)
  );
}

function ensureVisibleTopBlock(dom: Element) {
  const topBlock = Array.from(dom.children).find((node) => node.tagName.toLowerCase() === "block");
  if (!topBlock) return false;

  let updated = false;
  if (!topBlock.hasAttribute("x")) {
    topBlock.setAttribute("x", visibleStackPosition.x);
    updated = true;
  }
  if (!topBlock.hasAttribute("y")) {
    topBlock.setAttribute("y", visibleStackPosition.y);
    updated = true;
  }
  return updated;
}

export function sanitizeBlocklyXml(rawXml: string) {
  const trimmed = rawXml.trim();
  if (!trimmed) {
    return {
      xml: emptyBlocklyXml,
      warnings: [] as string[]
    };
  }

  let dom: Element;
  try {
    dom = Blockly.utils.xml.textToDom(trimmed);
  } catch {
    return {
      xml: emptyBlocklyXml,
      warnings: ["Blockly XML is invalid. Loading a blank workspace instead."]
    };
  }

  const knownBlockTypes = getKnownBlockTypes();
  const blockNodes = Array.from(dom.querySelectorAll("block"));
  if (blockNodes.length === 0) {
    return {
      xml: trimmed,
      warnings: []
    };
  }

  let removed = 0;
  ensureVisibleTopBlock(dom);
  for (const block of blockNodes) {
    const type = block.getAttribute("type");
    if (!type || knownBlockTypes.has(type)) continue;

    removed += 1;
    const nextBlock = block.querySelector("> next > block") as Element | null;

    if (nextBlock && block.parentNode) {
      block.parentNode.replaceChild(nextBlock, block);
      continue;
    }

    block.remove();
  }
  ensureVisibleTopBlock(dom);

  return {
    xml: Blockly.Xml.domToText(dom),
    warnings: removed > 0 ? [`Recovered from ${removed} unknown block${removed === 1 ? "" : "s"} in saved project.`] : []
  };
}

type BlocklyWorkspaceSyncResult =
  | { status: "guarded" | "unchanged" }
  | ({ status: "persisted" } & BlocklyWorkspaceSnapshot)
  | { status: "serialize-error" | "persist-error"; error: unknown };

type PersistBlocklyWorkspaceStateOptions = {
  workspace: Blockly.WorkspaceSvg;
  components: ComponentInstance[];
  previousXml: string;
  mounted: boolean;
  loading: boolean;
  explicitRecovery?: boolean;
  onChange: (program: ProgramStep[], blocksXml: string) => void;
};

/** Persists deliberate recovery while keeping normal programmatic-load events guarded. */
export function persistBlocklyWorkspaceState({
  workspace,
  components,
  previousXml,
  mounted,
  loading,
  explicitRecovery = false,
  onChange
}: PersistBlocklyWorkspaceStateOptions): BlocklyWorkspaceSyncResult {
  if (!mounted || (loading && !explicitRecovery)) return { status: "guarded" };

  let blocksXml: string;
  let nextProgram: ProgramStep[];
  try {
    blocksXml = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(workspace));
    if (!explicitRecovery && blocksXml === previousXml) return { status: "unchanged" };
    nextProgram = workspaceToProgram(workspace, components);
  } catch (error) {
    return { status: "serialize-error", error };
  }

  try {
    onChange(nextProgram, blocksXml);
  } catch (error) {
    return { status: "persist-error", error };
  }
  return { status: "persisted", blocksXml, program: nextProgram };
}

function blocklyThemeFor(themePreference: ThemePreference) {
  return themePreference === "dark" ? darkBlocklyTheme : lightBlocklyTheme;
}

function safeToolboxDefinition(): Blockly.utils.toolbox.ToolboxDefinition {
  const filteredCategories = toolbox.contents
    .map((category) => ({
      ...category,
      contents: category.contents.filter((entry) => entry.kind !== "block" || Boolean(Blockly.Blocks[entry.type]))
    }))
    .filter((category) => category.contents.length > 0);

  if (filteredCategories.length === 0) {
    return {
      kind: "categoryToolbox",
      contents: [
        {
          kind: "category",
          name: "Blocks",
          colour: "#12a988",
          contents: [{ kind: "block", type: "abl_delay" }]
        }
      ]
    };
  }

  return {
    kind: "categoryToolbox",
    contents: filteredCategories
  } as Blockly.utils.toolbox.ToolboxDefinition;
}

export function appendProgramBlock(workspace: Blockly.Workspace, type: string) {
  const tail = workspace.getTopBlocks(true).at(-1)?.lastConnectionInStack(false);
  Blockly.Events.setGroup(true);
  try {
    const block = Blockly.serialization.blocks.append({ type, x: 32, y: 32 }, workspace, { recordUndo: true });
    if (tail && block.previousConnection) tail.connect(block.previousConnection);
    return block;
  } finally {
    Blockly.Events.setGroup(false);
  }
}

export default function BlocklyWorkspace({ ref, components, componentDefinitions, xml, reloadKey, themePreference, onChange }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  const keyboardNavigationRef = useRef<KeyboardNavigation | null>(null);
  const loadingRef = useRef(false);
  const syncFrameRef = useRef<number | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  const lastWorkspaceState = useRef<BlocklyWorkspaceSnapshot | undefined>(undefined);
  const lastLoadedXml = useRef<string>("");
  const lastReloadKey = useRef<string>("");
  const initialThemePreferenceRef = useRef(themePreference);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [toolboxOpen, setToolboxOpen] = useState(() => !compactBlocklyViewport());
  const mountedRef = useRef(true);

  const componentsRef = useRef(components);
  const componentDefinitionsRef = useRef(componentDefinitions);
  componentsRef.current = components;
  componentDefinitionsRef.current = componentDefinitions;

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (syncFrameRef.current !== null) {
        window.cancelAnimationFrame(syncFrameRef.current);
        syncFrameRef.current = null;
      }
      if (resizeFrameRef.current !== null) {
        window.cancelAnimationFrame(resizeFrameRef.current);
        resizeFrameRef.current = null;
      }
    };
  }, []);

  const syncProjectFromWorkspace = useCallback((workspace: Blockly.WorkspaceSvg, explicitRecovery = false) => {
    const result = persistBlocklyWorkspaceState({
      workspace,
      components: componentsRef.current,
      previousXml: lastWorkspaceState.current?.blocksXml ?? "",
      mounted: mountedRef.current,
      loading: loadingRef.current,
      explicitRecovery,
      onChange: onChangeRef.current
    });

    if (result.status === "persisted") {
      const { program, blocksXml } = result;
      const snapshot = { program, blocksXml };
      lastWorkspaceState.current = snapshot;
      lastLoadedXml.current = blocksXml;
      setWorkspaceError(null);
      return snapshot;
    }
    if (result.status === "unchanged") return lastWorkspaceState.current;
    if (result.status === "persist-error") {
      console.error("Unable to sync blocks with project state.", result.error);
      setWorkspaceError("Blockly sync was interrupted and this project edit is being preserved.");
      return null;
    }
    if (result.status === "serialize-error") {
      console.error("Unable to sync workspace changes", result.error);
      setWorkspaceError("Blockly sync failed for this change. Try Recover blocks to keep going.");
      return null;
    }
  }, []);

  useImperativeHandle(ref, () => ({
    focusEditor() {
      const workspace = workspaceRef.current;
      if (!workspace) return false;
      const focusManager = Blockly.getFocusManager();
      const firstBlock = workspace.getTopBlocks(true)[0];
      Blockly.keyboardNavigationController.setIsActive(true);
      if (firstBlock instanceof Blockly.BlockSvg) focusManager.focusNode(firstBlock);
      else focusManager.focusTree(workspace);
      return true;
    },
    syncPendingEdits() {
      const workspace = workspaceRef.current;
      if (!workspace || lastReloadKey.current !== reloadKey) return;
      if (syncFrameRef.current !== null) {
        window.cancelAnimationFrame(syncFrameRef.current);
        syncFrameRef.current = null;
      }
      return syncProjectFromWorkspace(workspace);
    },
  }), [reloadKey, syncProjectFromWorkspace]);

  const scheduleSync = useCallback(
    (workspace: Blockly.WorkspaceSvg) => {
      if (!mountedRef.current) return;
      if (syncFrameRef.current !== null) {
        window.cancelAnimationFrame(syncFrameRef.current);
      }
      syncFrameRef.current = window.requestAnimationFrame(() => {
        syncFrameRef.current = null;
        if (!mountedRef.current || workspaceRef.current !== workspace) return;
        syncProjectFromWorkspace(workspace);
      });
    },
    [syncProjectFromWorkspace]
  );

  const clearWorkspace = useCallback(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    loadingRef.current = true;
    try {
      workspace.clear();
      lastWorkspaceState.current = undefined;
      syncProjectFromWorkspace(workspace, true);
      setWorkspaceError(null);
    } finally {
      loadingRef.current = false;
    }
  }, [syncProjectFromWorkspace]);

  const syncWorkspaceRender = useCallback((workspace: Blockly.WorkspaceSvg) => {
    try {
      Blockly.svgResize(workspace);
    } catch (error) {
      console.error("Failed to resize Blockly workspace.", error);
    }
  }, []);

  const scheduleWorkspaceResize = useCallback(
    (workspace: Blockly.WorkspaceSvg) => {
      if (!mountedRef.current) return;
      if (resizeFrameRef.current !== null) {
        window.cancelAnimationFrame(resizeFrameRef.current);
      }
      resizeFrameRef.current = window.requestAnimationFrame(() => {
        resizeFrameRef.current = null;
        if (!mountedRef.current || workspaceRef.current !== workspace) return;
        syncWorkspaceRender(workspace);
      });
    },
    [syncWorkspaceRender]
  );

  const focusLoadedStack = useCallback(
    (workspace: Blockly.WorkspaceSvg) => {
      const firstBlock = workspace.getTopBlocks(false)[0];
      if (!firstBlock) return;

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          if (!mountedRef.current || workspaceRef.current !== workspace) return;
          syncWorkspaceRender(workspace);
          workspace.centerOnBlock(firstBlock.id, true);
        });
      });
    },
    [syncWorkspaceRender]
  );

  const [announcement, setAnnouncement] = useState("");
  const addBlock = (type: string, label: string) => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const block = appendProgramBlock(workspace, type);
    syncProjectFromWorkspace(workspace);
    workspace.centerOnBlock(block.id, true);
    setAnnouncement(`Added ${label}. Program now contains ${workspace.getAllBlocks(false).length} blocks.`);
  };

  useEffect(() => {
    setBlocklyComponentProvider(() => componentsRef.current);
    setBlocklyComponentDefinitionProvider(() => componentDefinitionsRef.current);
    registerArduinoBlocks();
    if (workspaceRef.current) {
      workspaceRef.current.dispose();
      workspaceRef.current = null;
    }
    lastWorkspaceState.current = undefined;
    lastLoadedXml.current = "";
    lastReloadKey.current = "";

    if (!containerRef.current) return;
    const compactMedia = window.matchMedia(compactBlocklyQuery);
    const compactWorkspace = compactMedia.matches;
    const initialToolboxOpen = !compactWorkspace;
    setToolboxOpen(initialToolboxOpen);
    try {
      registerKeyboardNavigation();
      const workspace = Blockly.inject(containerRef.current, {
        toolbox: safeToolboxDefinition(),
        media: new URL(`${import.meta.env.BASE_URL}blockly-media/`, document.baseURI).href,
        trashcan: true,
        scrollbars: true,
        theme: blocklyThemeFor(initialThemePreferenceRef.current),
        grid: {
          spacing: 24,
          length: 2,
          colour: initialThemePreferenceRef.current === "dark" ? "#335875" : "#cddfe9",
          snap: false
        },
        move: { scrollbars: true, drag: true, wheel: true },
        zoom: {
          controls: false,
          wheel: false,
          pinch: true,
          startScale: compactWorkspace ? 0.7 : 0.92,
          maxScale: 1.6,
          minScale: 0.45
        },
        renderer: "zelos"
      });

      workspaceRef.current = workspace;
      workspace.getSvgGroup().setAttribute("aria-label", "Arduino blocks workspace");
      const keyboardNavigation = new KeyboardNavigation(workspace);
      keyboardNavigationRef.current = keyboardNavigation;
      workspace.getToolbox()?.setVisible(initialToolboxOpen);
      const listener = (event: Blockly.Events.Abstract) => {
        if (loadingRef.current || event.isUiEvent) return;
        scheduleSync(workspace);
      };
      const resizeListener = () => scheduleWorkspaceResize(workspace);
      const compactLayoutListener = (event: MediaQueryListEvent) => {
        const nextOpen = !event.matches;
        setToolboxOpen(nextOpen);
        workspace.getToolbox()?.setVisible(nextOpen);
        scheduleWorkspaceResize(workspace);
        if (!nextOpen) focusLoadedStack(workspace);
      };
      const resizeObserver =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(() => {
              scheduleWorkspaceResize(workspace);
            });
      workspace.addChangeListener(listener);
      window.addEventListener("resize", resizeListener);
      compactMedia.addEventListener("change", compactLayoutListener);
      if (resizeObserver && containerRef.current) {
        resizeObserver.observe(containerRef.current);
        if (containerRef.current.parentElement) {
          resizeObserver.observe(containerRef.current.parentElement);
        }
      }
      syncWorkspaceRender(workspace);
      scheduleWorkspaceResize(workspace);
      setWorkspaceError(null);

      return () => {
        workspace.removeChangeListener(listener);
        window.removeEventListener("resize", resizeListener);
        compactMedia.removeEventListener("change", compactLayoutListener);
        resizeObserver?.disconnect();
        keyboardNavigation.dispose();
        keyboardNavigationRef.current = null;
        if (resizeFrameRef.current !== null) {
          window.cancelAnimationFrame(resizeFrameRef.current);
          resizeFrameRef.current = null;
        }
        workspace.dispose();
        workspaceRef.current = null;
        lastWorkspaceState.current = undefined;
        lastLoadedXml.current = "";
        lastReloadKey.current = "";
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to create Blockly workspace.";
      setWorkspaceError(message);
      console.error("Unable to initialize Blockly", error);
      workspaceRef.current = null;
    }
  }, [focusLoadedStack, scheduleSync, scheduleWorkspaceResize, syncWorkspaceRender]);

  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace || !mountedRef.current) return;
    if (syncFrameRef.current !== null) {
      window.cancelAnimationFrame(syncFrameRef.current);
      syncFrameRef.current = null;
    }

    const prepared = sanitizeBlocklyXml(xml);
    const shouldReload = lastReloadKey.current !== reloadKey;
    const sameState = !shouldReload && prepared.xml === lastLoadedXml.current;

    loadingRef.current = true;
    try {
      if (sameState) {
        if (prepared.warnings.length > 0) {
          setWorkspaceError(prepared.warnings.join(" "));
        }
        scheduleWorkspaceResize(workspace);
        loadingRef.current = false;
        return;
      }

      const dom = Blockly.utils.xml.textToDom(prepared.xml);
      lastWorkspaceState.current = undefined;
      lastLoadedXml.current = prepared.xml;
      lastReloadKey.current = reloadKey;
      Blockly.Xml.clearWorkspaceAndLoadFromXml(dom, workspace);
      if (prepared.warnings.length > 0) {
        syncProjectFromWorkspace(workspace, true);
        setWorkspaceError(prepared.warnings.join(" "));
      } else {
        setWorkspaceError(null);
      }
      workspace.refreshToolboxSelection();
      syncWorkspaceRender(workspace);
      scheduleWorkspaceResize(workspace);
      focusLoadedStack(workspace);
    } catch (error) {
      if (!mountedRef.current) return;
      console.error("Failed to load Blockly XML. Falling back to empty canvas.", error);
      workspace.clear();
      lastLoadedXml.current = emptyBlocklyXml;
      lastReloadKey.current = reloadKey;
      syncProjectFromWorkspace(workspace, true);
      syncWorkspaceRender(workspace);
      scheduleWorkspaceResize(workspace);
      setWorkspaceError("Loaded an older/invalid blocks XML. Your project was restored as an empty canvas.");
    } finally {
      loadingRef.current = false;
    }
  }, [focusLoadedStack, reloadKey, scheduleWorkspaceResize, syncProjectFromWorkspace, syncWorkspaceRender, xml]);

  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!mountedRef.current) return;
    workspace?.setTheme(blocklyThemeFor(themePreference));
    workspace?.refreshToolboxSelection();
    if (workspace) scheduleWorkspaceResize(workspace);
  }, [themePreference, scheduleWorkspaceResize]);

  useEffect(() => {
    setBlocklyComponentProvider(() => componentsRef.current);
    setBlocklyComponentDefinitionProvider(() => componentDefinitionsRef.current);
  }, [components, componentDefinitions]);

  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    workspace.getToolbox()?.setVisible(toolboxOpen);
    scheduleWorkspaceResize(workspace);
  }, [scheduleWorkspaceResize, themePreference, toolboxOpen]);

  return (
    <div className="block-studio">
      <div className="block-studio-header">
        <div>
          <strong>Arduino canvas</strong>
        </div>
        <div className="block-studio-pills" aria-label="Block editor status">
          <button
            className="blockly-toolbox-toggle"
            type="button"
            aria-controls="blockly-editor-canvas"
            aria-expanded={toolboxOpen}
            aria-label={toolboxOpen ? "Hide block menu" : "Show block menu"}
            title={toolboxOpen ? "Hide block menu" : "Show block menu"}
            onClick={() => setToolboxOpen(!toolboxOpen)}
          >
            {toolboxOpen ? <PanelLeftClose size={17} aria-hidden="true" /> : <PanelLeftOpen size={17} aria-hidden="true" />}

          </button>
          {workspaceError ? <span className="block-studio-warning">{workspaceError}</span> : null}
          <BlockFinder onAdd={addBlock} />
          {workspaceError ? (
            <button className="mini-action" onClick={clearWorkspace} title="Clear the Blockly workspace and continue">
              Recover blocks
            </button>
          ) : null}
          <button
            className="mini-action"
            type="button"
            onClick={() => keyboardNavigationRef.current?.toggleShortcutDialog()}
            title="Show Blockly keyboard shortcuts"
            aria-label="Keyboard help"
          >
            <Keyboard size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="block-studio-canvas">
        <div id="shortcuts" />
        <div className="editor-view-controls" role="group" aria-label="Canvas view">
          <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => workspaceRef.current?.zoomCenter(-1)}><Minus size={17} /></button>
          <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => workspaceRef.current?.zoomCenter(1)}><Plus size={17} /></button>
          <button type="button" title="Fit all blocks" aria-label="Fit all blocks" onClick={() => workspaceRef.current?.zoomToFit()}><Maximize size={16} /></button>
        </div>
        <div className="editor-sr-status" role="status">{announcement}</div>
        <div className="blockly-host" id="blockly-editor-canvas" ref={containerRef} />
      </div>
    </div>
  );
}
