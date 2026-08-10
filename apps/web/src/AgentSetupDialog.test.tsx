// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentSetupDialog from "./AgentSetupDialog";

function renderDialog(onClose = vi.fn(), onPlatformChange = vi.fn(), onCopy = vi.fn()) {
  const opener = document.createElement("button");
  opener.textContent = "Open setup";
  document.body.append(opener);
  opener.focus();

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <AgentSetupDialog
        selectedPlatform="mac"
        onPlatformChange={onPlatformChange}
        onCopy={onCopy}
        onClose={onClose}
      />
    );
  });

  return { container, onClose, onPlatformChange, onCopy, opener, root };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.body.style.overflow = "";
});

describe("AgentSetupDialog", () => {
  it("exposes a labelled dialog, described instructions, and complete platform tabs", () => {
    const html = renderToStaticMarkup(
      <AgentSetupDialog
        selectedPlatform="mac"
        onPlatformChange={vi.fn()}
        onCopy={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="agent-setup-title"');
    expect(html).toContain('aria-describedby="agent-setup-description"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-controls="agent-setup-panel-mac"');
    expect(html).toContain('aria-label="Copy Install Arduino CLI command"');
  });

  it("moves focus inside, locks page scrolling, closes on Escape, and restores focus", () => {
    document.body.style.overflow = "auto";
    const view = renderDialog();

    expect(document.activeElement?.getAttribute("role")).toBe("tab");
    expect(document.activeElement?.textContent).toContain("macOS");
    expect(document.body.style.overflow).toBe("hidden");

    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(view.onClose).toHaveBeenCalledTimes(1);

    act(() => view.root.unmount());
    expect(document.body.style.overflow).toBe("auto");
    expect(document.activeElement).toBe(view.opener);
  });

  it("traps forward and reverse Tab navigation inside the dialog", () => {
    const view = renderDialog();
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
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(last);

    act(() => view.root.unmount());
  });

  it("supports arrow-key platform selection and closes only from the scrim itself", () => {
    const view = renderDialog();
    const tabs = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));

    act(() => tabs[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
    expect(view.onPlatformChange).toHaveBeenCalledWith("windows");

    act(() => view.container.querySelector<HTMLElement>('[role="dialog"]')?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(view.onClose).not.toHaveBeenCalled();

    act(() => view.container.querySelector<HTMLElement>(".modal-scrim")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(view.onClose).toHaveBeenCalledTimes(1);

    act(() => view.root.unmount());
  });

  it("shows a zero-Terminal preparation flow only for the packaged desktop variant", () => {
    const html = renderToStaticMarkup(
      <AgentSetupDialog
        variant="desktop"
        selectedPlatform="mac"
        onPlatformChange={vi.fn()}
        onCopy={vi.fn()}
        onPrepareArduinoUno={vi.fn()}
        desktopReadiness={{
          agentReady: true,
          cliReady: true,
          coreReady: false,
          librariesReady: false,
          libraryDetail: "Servo@1.3.0 is not installed.",
          busy: false,
          message: "Ready to prepare this project."
        }}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain("Prepare Arduino Uno support");
    expect(html).toContain("No Terminal, Node.js, or repository clone is needed");
    expect(html).toContain("Arduino CLI 1.5.1 included");
    expect(html).toContain("Servo@1.3.0 is not installed");
    expect(html).toContain("macOS may separately ask to install Rosetta");
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("Copy all commands");
    expect(html).not.toContain("brew install");
  });
});
