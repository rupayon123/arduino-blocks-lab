import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

describe("workspace layout contracts", () => {
  it("keeps the More popover out of a vertical scroll trap", () => {
    expect(styles).toMatch(/\.mode-stack\s*\{[^}]*overflow:\s*visible;/u);
    expect(styles).toMatch(/\.topbar\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*50;/u);
  });

  it("keeps every generated-code tab reachable on a narrow viewport", () => {
    expect(styles).toMatch(/\.code-view-tabs\s*\{[^}]*overflow-x:\s*auto;[^}]*overflow-y:\s*hidden;/u);
  });

  it("gives the desktop generated-code panel a concrete viewport height", () => {
    expect(styles).toMatch(
      /\.workspace-grid\.view-code\s*>\s*\.main-panel\s*\{[^}]*height:\s*calc\(100dvh\s*-\s*118px\);[^}]*min-height:\s*560px;/u
    );
  });

  it("gives the mobile Blockly menu control a full touch target", () => {
    expect(styles).toMatch(/\.blockly-toolbox-toggle\s*\{[^}]*display:\s*none;/u);
    expect(styles).toMatch(
      /@media \(max-width: 640px\)[\s\S]*\.blockly-toolbox-toggle\s*\{[^}]*min-height:\s*44px;[^}]*display:\s*inline-flex;/u
    );
  });
});
