// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AutosaveStatus,
  BoardTargetSearchInput,
  boardConnectionPinAccessibleName,
  componentPinAccessibleName
} from "./App";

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

describe("App accessibility affordances", () => {
  it("gives the board-target search field a contextual accessible name", () => {
    const view = render(<BoardTargetSearchInput value="nano" onChange={vi.fn()} />);
    const input = view.container.querySelector<HTMLInputElement>('input[aria-label="Search Arduino board targets"]');

    expect(input?.value).toBe("nano");

    act(() => view.root.unmount());
  });

  it("creates unique contextual names for both editable pin controls", () => {
    expect(componentPinAccessibleName("Red LED", "Signal")).toBe("Red LED: Signal pin setting");
    expect(boardConnectionPinAccessibleName("Red LED", "Signal")).toBe("Board pin for Red LED: Signal");
  });

  it("keeps autosave feedback in the same polite atomic live region when saving fails", () => {
    const view = render(<AutosaveStatus error={null} savedAt={null} />);
    const liveRegion = view.container.querySelector<HTMLElement>('[role="status"]');

    expect(liveRegion?.getAttribute("aria-live")).toBe("polite");
    expect(liveRegion?.getAttribute("aria-atomic")).toBe("true");
    expect(liveRegion?.textContent).toContain("Autosave ready");

    act(() => view.root.render(<AutosaveStatus error="Disk unavailable" savedAt={null} />));

    expect(view.container.querySelector('[role="status"]')).toBe(liveRegion);
    expect(liveRegion?.textContent).toContain("Autosave needs attention: Disk unavailable");

    act(() => view.root.unmount());
  });
});
