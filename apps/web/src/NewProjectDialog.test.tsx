// @vitest-environment jsdom

import { act, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewProjectDialog, { type NewProjectStyle } from "./NewProjectDialog";

const starters = [
  {
    id: "blink",
    tag: "First upload",
    goal: "Blink the built-in LED.",
    project: {
      schemaVersion: "2.0.0" as const,
      name: "Blink",
      boardId: "arduino-uno",
      components: [],
      program: []
    }
  },
  {
    id: "button-led",
    tag: "Input",
    goal: "Use a button to control an LED.",
    project: {
      schemaVersion: "2.0.0" as const,
      name: "Button LED",
      boardId: "arduino-uno",
      components: [],
      program: []
    }
  }
];

const styles = [
  { id: "icon" as const, title: "Icon Blocks", kicker: "picture-first", detail: "Build with picture cards." },
  { id: "blocks" as const, title: "Blocks", kicker: "blocks-first", detail: "Build with text blocks." }
];

function renderDialog(onClose = vi.fn()) {
  const opener = document.createElement("button");
  opener.textContent = "Open new project";
  document.body.append(opener);
  opener.focus();

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onStyleChange = vi.fn();

  function Harness() {
    const [selectedStyle, setSelectedStyle] = useState<NewProjectStyle>("blocks");
    const handleStyleChange = (style: NewProjectStyle) => {
      onStyleChange(style);
      setSelectedStyle(style);
    };

    return (
      <NewProjectDialog
        starters={starters}
        styles={styles}
        selectedStyle={selectedStyle}
        onStyleChange={handleStyleChange}
        onSelectStarter={vi.fn()}
        onCreateBlank={vi.fn()}
        onClose={() => onClose()}
      />
    );
  }

  act(() => root.render(<Harness />));
  return { container, onClose, onStyleChange, opener, root };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

describe("NewProjectDialog", () => {
  it("makes every starter and the honest blank-project path accessible", () => {
    const html = renderToStaticMarkup(
      <NewProjectDialog
        starters={starters}
        styles={styles}
        selectedStyle="blocks"
        onStyleChange={vi.fn()}
        onSelectStarter={vi.fn()}
        onCreateBlank={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain("Choose a starting point");
    expect(html).toContain('aria-label="Use Blink starter"');
    expect(html).toContain('aria-label="Use Button LED starter"');
    expect(html).toContain("Create blank project");
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-describedby="coding-style-description"');
  });

  it("keeps one coding-style radio in the Tab order and exposes its selected state", () => {
    const view = renderDialog();
    const radios = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));

    expect(radios).toHaveLength(2);
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0]);

    act(() => view.root.unmount());
  });

  it("selects and focuses coding styles with ArrowLeft, ArrowRight, Home, and End", () => {
    const view = renderDialog();
    const radios = () => Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));

    radios()[1]?.focus();
    act(() =>
      radios()[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }))
    );
    expect(radios().map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(radios().map((radio) => radio.tabIndex)).toEqual([0, -1]);
    expect(document.activeElement).toBe(radios()[0]);

    act(() =>
      radios()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }))
    );
    expect(radios().map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    expect(document.activeElement).toBe(radios()[1]);

    act(() => radios()[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })));
    expect(radios()[0]?.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radios()[0]);

    act(() => radios()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })));
    expect(radios()[1]?.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(radios()[1]);
    expect(view.onStyleChange.mock.calls.map(([style]) => style)).toEqual(["icon", "blocks", "icon", "blocks"]);

    act(() => view.root.unmount());
  });

  it("restores the workspace before the parent focuses newly loaded content", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const workspaceWasInert = vi.fn();

    function Harness() {
      const [open, setOpen] = useState(true);
      const heading = useRef<HTMLHeadingElement>(null);
      useLayoutEffect(() => {
        if (!open && heading.current) {
          workspaceWasInert(Boolean(heading.current.closest("[inert]")));
          heading.current.focus();
        }
      }, [open]);

      return <>
        <main><h2 ref={heading} tabIndex={-1}>Build</h2></main>
        {open && <NewProjectDialog
          starters={starters}
          styles={styles}
          selectedStyle="blocks"
          onStyleChange={vi.fn()}
          onSelectStarter={() => setOpen(false)}
          onCreateBlank={vi.fn()}
          onClose={vi.fn()}
        />}
      </>;
    }

    try {
      act(() => root.render(<Harness />));
      expect(container.querySelector("main")?.hasAttribute("inert")).toBe(true);
      act(() => container.querySelector<HTMLButtonElement>('[aria-label="Use Blink starter"]')?.click());
      expect(workspaceWasInert).toHaveBeenCalledExactlyOnceWith(false);
      expect(document.activeElement).toBe(container.querySelector("h2"));
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("moves focus inside, traps Tab, closes on Escape, and restores the opener", () => {
    document.body.style.overflow = "auto";
    const view = renderDialog();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Use Blink starter");
    expect(view.opener.hasAttribute("inert")).toBe(true);
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(view.onClose).toHaveBeenCalledTimes(1);

    const dialog = view.container.querySelector<HTMLElement>('[role="dialog"]');
    const focusable = Array.from(
      dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]):not([tabindex="-1"]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ) ?? []
    );
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;

    last.focus();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(first);

    first.focus();
    act(() =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }))
    );
    expect(document.activeElement).toBe(last);

    act(() => view.root.unmount());
    expect(document.body.style.overflow).toBe("auto");
    expect(view.opener.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(view.opener);
  });

  it("restores a mounted workspace fallback when the landing-page opener has unmounted", () => {
    const fallback = document.createElement("button");
    fallback.textContent = "New project";
    document.body.append(fallback);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    act(() =>
      root.render(
        <NewProjectDialog
          starters={starters}
          styles={styles}
          selectedStyle="blocks"
          onStyleChange={vi.fn()}
          onSelectStarter={vi.fn()}
          onCreateBlank={vi.fn()}
          onClose={vi.fn()}
          returnFocusRef={{ current: fallback }}
        />
      )
    );
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Use Blink starter");

    act(() => root.unmount());
    expect(document.activeElement).toBe(fallback);
  });

  it("focuses the labelled dialog surface when no starter action is available", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    act(() =>
      root.render(
        <NewProjectDialog
          starters={[]}
          styles={[]}
          selectedStyle="blocks"
          onStyleChange={vi.fn()}
          onSelectStarter={vi.fn()}
          onCreateBlank={vi.fn()}
          onClose={vi.fn()}
        />
      )
    );

    expect(document.activeElement?.getAttribute("role")).toBe("dialog");
    act(() => root.unmount());
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.body.style.overflow = "";
});
