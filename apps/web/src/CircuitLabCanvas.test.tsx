// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CircuitEndpoint, PinValue, ProjectDocument } from "@abl/block-schema";
import { boards, components, starterProjects } from "@abl/catalog";
import CircuitLabCanvas, { boardVisualTag, endpointKey } from "./CircuitLabCanvas";
import type { CircuitRuntimeSnapshot } from "./circuitRuntime";

function runtimeSnapshot(
  pinValues: Record<string, PinValue>,
  componentState: CircuitRuntimeSnapshot["componentState"]
): CircuitRuntimeSnapshot {
  return {
    pinValues,
    componentState,
    serialLog: [],
    running: false,
    stepIndex: 0,
    delayRemainingMs: 0,
    warnings: []
  };
}

function renderCanvas(project: ProjectDocument, snapshot: CircuitRuntimeSnapshot) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  const render = (nextSnapshot: CircuitRuntimeSnapshot) => {
    act(() => {
      root.render(
        <CircuitLabCanvas
          project={project}
          board={boards.find((board) => board.id === project.boardId)}
          definitions={components}
          runtimeSnapshot={nextSnapshot}
        />
      );
    });
  };

  render(snapshot);
  return {
    container,
    render,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    }
  };
}

function renderInteractiveCanvas(
  project: ProjectDocument,
  handlers: Partial<React.ComponentProps<typeof CircuitLabCanvas>> = {}
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <CircuitLabCanvas
        project={project}
        board={boards.find((board) => board.id === project.boardId)}
        definitions={components}
        {...handlers}
      />
    );
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    }
  };
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("direct circuit editor", () => {
  it("uses locally bundled board tags for all supported Arduino boards", () => {
    expect(boardVisualTag("arduino-uno")).toBe("wokwi-arduino-uno");
    expect(boardVisualTag("arduino-nano")).toBe("wokwi-arduino-nano");
    expect(boardVisualTag("arduino-mega")).toBe("wokwi-arduino-mega");
    expect(boardVisualTag("unknown-board")).toBeNull();
  });

  it("creates stable physical terminal keys for typed endpoints", () => {
    const endpoints: CircuitEndpoint[] = [
      { kind: "board-pin", id: "one", boardId: "arduino-uno", pin: "13" },
      { kind: "component-pin", id: "two", componentId: "led-1", pin: "signal" },
      { kind: "breadboard-hole", id: "three", breadboardId: "main", hole: "a1" },
      { kind: "breadboard-rail", id: "four", breadboardId: "main", rail: "negative" }
    ];

    expect(endpoints.map(endpointKey)).toEqual([
      "board:arduino-uno:13",
      "component:led-1:signal",
      "breadboard:main:hole:a1",
      "breadboard:main:rail:negative:all"
    ]);
  });

  it("renders real board and golden-project component visuals without browser registration", () => {
    const project = starterProjects.buttonLed;
    const markup = renderToStaticMarkup(
      <CircuitLabCanvas
        project={project}
        board={boards.find((board) => board.id === project.boardId)}
        definitions={components}
      />
    );

    expect(markup).toContain("Direct circuit editor");
    expect(markup).toContain("wokwi-arduino-uno");
    expect(markup).toContain("wokwi-pushbutton");
    expect(markup).toContain("wokwi-led");
    expect(markup).toContain("wokwi-resistor");
    expect(markup).toContain("Breadboard terminals");
    expect(markup).toContain("Find a part");
  });

  it("drives the Uno L LED only from the runtime D13 pin", () => {
    const project = starterProjects.blink;
    const builtInLed = project.components[0];
    if (!builtInLed) throw new Error("Blink fixture is missing its built-in LED component.");
    const configuredComponentState = {
      [builtInLed.id]: { signal: 13 }
    };
    const view = renderCanvas(project, runtimeSnapshot({}, configuredComponentState));
    const board = view.container.querySelector("wokwi-arduino-uno") as HTMLElement & { led13?: boolean };

    expect(board.led13).toBe(false);

    view.render(runtimeSnapshot({ "13": "LOW" }, configuredComponentState));
    expect(board.led13).toBe(false);

    view.render(runtimeSnapshot({ "13": "HIGH" }, configuredComponentState));
    expect(board.led13).toBe(true);

    view.render(runtimeSnapshot({ D13: "HIGH" }, configuredComponentState));
    expect(board.led13).toBe(true);

    view.unmount();
  });

  it("keeps component visuals driven by component runtime state", () => {
    const project = starterProjects.externalLed;
    const externalLed = project.components.find((instance) => instance.componentId === "led");
    if (!externalLed) throw new Error("External LED fixture is missing its LED component.");

    const view = renderCanvas(
      project,
      runtimeSnapshot(
        { "13": "LOW" },
        {
          [externalLed.id]: { signal: "HIGH" }
        }
      )
    );
    const board = view.container.querySelector("wokwi-arduino-uno") as HTMLElement & { led13?: boolean };
    const led = view.container.querySelector("wokwi-led") as HTMLElement & { value?: boolean };

    expect(board.led13).toBe(false);
    expect(led.value).toBe(true);

    view.render(
      runtimeSnapshot(
        { "13": "HIGH" },
        {
          [externalLed.id]: { signal: "LOW" }
        }
      )
    );
    expect(board.led13).toBe(true);
    expect(led.value).toBe(false);

    view.unmount();
  });

  it("politely announces keyboard part movement with its resulting position", () => {
    const onMoveComponent = vi.fn();
    const project = starterProjects.externalLed;
    const movable = project.components[0]!;
    const view = renderInteractiveCanvas(project, { onMoveComponent });
    const handle = view.container.querySelector<HTMLButtonElement>(`[aria-label^="Move ${movable.label}"]`);

    act(() => handle?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));

    expect(onMoveComponent).toHaveBeenCalledWith(movable.id, 15, 20);
    const announcement = view.container.querySelector('[data-testid="circuit-announcement"]');
    expect(announcement?.getAttribute("aria-live")).toBe("polite");
    expect(announcement?.textContent).toContain(`${movable.label} moved right`);
    expect(announcement?.textContent).toContain("15% across");
    view.unmount();
  });

  it("announces keyboard wire connection and reconnection progress", () => {
    const onConnectTerminals = vi.fn();
    const onReconnectWire = vi.fn();
    const project = starterProjects.externalLed;
    const view = renderInteractiveCanvas(project, { onConnectTerminals, onReconnectWire });
    const terminals = Array.from(view.container.querySelectorAll<HTMLButtonElement>(".circuit-terminal"));

    act(() => terminals[0]?.click());
    expect(view.container.querySelector('[data-testid="circuit-announcement"]')?.textContent).toContain("Wire start selected");
    act(() => terminals[1]?.click());
    expect(onConnectTerminals).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[data-testid="circuit-announcement"]')?.textContent).toContain("Wire connected");

    const wire = view.container.querySelector<SVGPathElement>('.direct-wire-hit[role="button"]');
    act(() => wire?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const reconnectButton = Array.from(view.container.querySelectorAll<HTMLButtonElement>(".circuit-inspector-actions button"))
      .find((button) => button.textContent?.includes("Reconnect start"));
    act(() => reconnectButton?.click());
    expect(view.container.querySelector('[data-testid="circuit-announcement"]')?.textContent).toContain("Choose a new terminal for the wire start");
    act(() => terminals[2]?.click());
    expect(onReconnectWire).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[data-testid="circuit-announcement"]')?.textContent).toContain("Wire start reconnected");
    view.unmount();
  });

  it("announces undo and redo actions from the keyboard-operable toolbar", () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const view = renderInteractiveCanvas(starterProjects.externalLed, { onUndo, onRedo, canUndo: true, canRedo: true });

    act(() => view.container.querySelector<HTMLButtonElement>('[aria-label="Undo circuit edit"]')?.click());
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[data-testid="circuit-announcement"]')?.textContent).toBe("Circuit edit undone.");

    act(() => view.container.querySelector<HTMLButtonElement>('[aria-label="Redo circuit edit"]')?.click());
    expect(onRedo).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[data-testid="circuit-announcement"]')?.textContent).toBe("Circuit edit redone.");
    view.unmount();
  });
});
