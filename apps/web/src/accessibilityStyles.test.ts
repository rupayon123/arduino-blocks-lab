import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("high contrast stylesheet contract", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

  it("preserves focus, status, controls, terminals, and wires in forced-colors mode", () => {
    expect(css).toContain("@media (forced-colors: active)");
    expect(css).toMatch(/focus-visible[\s\S]*Highlight/u);
    expect(css).toMatch(/\.status-strip[\s\S]*CanvasText/u);
    expect(css).toMatch(/\.direct-wire-visible[\s\S]*CanvasText/u);
    expect(css).toMatch(/\.circuit-terminal[\s\S]*ButtonText/u);
  });

  it("strengthens interactive boundaries when more contrast is requested", () => {
    expect(css).toContain("@media (prefers-contrast: more)");
    expect(css).toMatch(/prefers-contrast: more[\s\S]*focus-visible/u);
    expect(css).toMatch(/prefers-contrast: more[\s\S]*direct-wire-visible/u);
  });

  it("keeps every search field visibly focused in standard and forced colors", () => {
    expect(css).toMatch(/\.idea-search:focus-within,[\s\S]*\.circuit-part-search:focus-within[\s\S]*var\(--focus-ring\)/u);
    expect(css).toMatch(/forced-colors: active[\s\S]*\.idea-search:focus-within,[\s\S]*\.circuit-part-search:focus-within[\s\S]*Highlight/u);
  });

  it("uses readable semantic ink colors for small status text", () => {
    expect(css).toMatch(/\.status-strip \.online\s*\{[^}]*var\(--green-ink\)/u);
    expect(css).toMatch(/\.status-strip \.offline,[\s\S]*\.status-strip \.warning\s*\{[^}]*var\(--coral-ink\)/u);
    expect(css).toMatch(/\.simulator-stats \.warning strong\s*\{[^}]*var\(--amber-ink\)/u);
  });

  it("keeps small branded badges on the high-contrast action color in both themes", () => {
    expect(css).toMatch(/\.new-project-starter-number\s*\{[^}]*background:\s*var\(--action\);[^}]*color:\s*#fff;/u);
    expect(css).not.toMatch(/\.style-(?:icon|code) \.brand-mark\s*\{[^}]*linear-gradient/u);
  });

  it("keeps Blockly keyboard help readable and dismissible on a phone", () => {
    expect(css).toMatch(
      /@media \(max-width: 640px\)[\s\S]*#shortcuts \.shortcut-modal\s*\{[^}]*width:\s*calc\(100vw - 32px\);[^}]*max-width:\s*none;/u
    );
    expect(css).toMatch(/#shortcuts \.shortcut-combo\s*\{[^}]*flex-wrap:\s*wrap;/u);
    expect(css).toMatch(
      /#shortcuts \.shortcut-modal \.close-modal\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/u
    );
  });
});
