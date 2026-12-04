import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import BlocklyWorkspace from "./BlocklyWorkspace";

const props = {
  components: [],
  componentDefinitions: [],
  xml: "",
  reloadKey: "test",
  themePreference: "light" as const,
  onChange: () => undefined
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("BlocklyWorkspace mobile toolbox", () => {
  it("starts with the toolbox closed so the loaded program fits on a phone", () => {
    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: true })
    });

    const html = renderToStaticMarkup(<BlocklyWorkspace {...props} />);

    expect(html).toContain('class="blockly-toolbox-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Show block menu");
    expect(html).toContain("Find blocks");
    expect(html).toContain('aria-label="Fit all blocks"');
    expect(html).toContain("Keyboard help");
    expect(html).toContain('id="shortcuts"');
  });

  it("keeps the toolbox open by default on a wide screen", () => {
    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: false })
    });

    const html = renderToStaticMarkup(<BlocklyWorkspace {...props} />);

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("Hide block menu");
  });
});
