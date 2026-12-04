import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

describe("workspace layout contracts", () => {
  it("keeps the More popover out of a vertical scroll trap", () => {
    expect(styles).toMatch(/\.mode-stack\s*\{[^}]*overflow:\s*visible;/u);
    expect(styles).toMatch(/\.topbar\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*50;/u);
  });

  it("fits the code language tabs in a narrow viewport with wrapped labels and touch targets", () => {
    expect(styles).toMatch(
      /@media \(max-width: 640px\)\s*\{\s*\.code-view-tabs\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\);\s*[^}]*\}\s*\.code-view-tabs button\s*\{[^}]*min-height:\s*44px;[^}]*white-space:\s*normal;/u
    );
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
