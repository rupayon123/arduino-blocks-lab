// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodeViewTabs, WorkspaceMoreMenu, serialEventClosesActiveMonitor, type CodeView } from "./App";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function render(element: React.ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, root };
}

describe("WorkspaceMoreMenu", () => {
  it("closes after an action, resets its scroll container, and restores focus to More", () => {
    const onGeneratedCode = vi.fn();
    const view = render(
      <div className="mode-stack">
        <WorkspaceMoreMenu
          onGeneratedCode={onGeneratedCode}
          onLessons={vi.fn()}
          onDownloadSketch={vi.fn()}
          onBuildGuide={vi.fn()}
          onWokwiExport={vi.fn()}
          onHardwarePacks={vi.fn()}
        />
      </div>
    );
    const stack = view.container.querySelector<HTMLElement>(".mode-stack")!;
    const details = view.container.querySelector<HTMLDetailsElement>("details")!;
    const summary = view.container.querySelector<HTMLElement>("summary")!;
    const generatedCode = Array.from(view.container.querySelectorAll<HTMLButtonElement>("button"))
      .find((button) => button.textContent?.includes("Generated code"))!;

    details.open = true;
    generatedCode.focus();
    act(() => generatedCode.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(summary);
    expect(onGeneratedCode).not.toHaveBeenCalled();

    details.open = true;
    stack.scrollTop = 56;
    generatedCode.focus();
    act(() => generatedCode.click());

    expect(onGeneratedCode).toHaveBeenCalledTimes(1);
    expect(details.open).toBe(false);
    expect(stack.scrollTop).toBe(0);
    expect(document.activeElement).toBe(summary);

    act(() => view.root.unmount());
  });
});

describe("CodeViewTabs", () => {
  function Harness() {
    const [selected, setSelected] = useState<CodeView>("cpp");
    return (
      <CodeViewTabs selected={selected} onChange={setSelected}>
        <p>Generated code editor</p>
      </CodeViewTabs>
    );
  }

  it("exposes tabs and their selected panel with the complete ARIA relationship", () => {
    const view = render(<Harness />);
    const tabs = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const panel = view.container.querySelector<HTMLElement>('[role="tabpanel"]')!;

    expect(tabs).toHaveLength(3);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs[0]?.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.getAttribute("aria-labelledby")).toBe(tabs[0]?.id);

    act(() => view.root.unmount());
  });

  it("supports arrow, Home, and End navigation with focus following selection", () => {
    const view = render(<Harness />);
    const tabs = () => Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));

    tabs()[0]?.focus();
    act(() => tabs()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
    expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs()[1]);

    act(() => tabs()[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })));
    expect(tabs()[2]?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs()[2]);

    act(() => tabs()[2]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })));
    expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs()[0]);

    act(() => view.root.unmount());
  });
});

describe("serial monitor event state", () => {
  it("closes only the active monitor when the agent reports its process ended", () => {
    expect(serialEventClosesActiveMonitor({ type: "serial.closed", port: "/dev/cu.uno" }, "/dev/cu.uno")).toBe(true);
    expect(serialEventClosesActiveMonitor({ type: "serial.closed" }, "/dev/cu.uno")).toBe(true);
    expect(serialEventClosesActiveMonitor({ type: "serial.closed", port: "/dev/cu.other" }, "/dev/cu.uno")).toBe(false);
    expect(serialEventClosesActiveMonitor({ type: "serial.data", port: "/dev/cu.uno" }, "/dev/cu.uno")).toBe(false);
  });
});
