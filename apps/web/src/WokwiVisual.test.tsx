import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import WokwiVisual from "./WokwiVisual";

describe("WokwiVisual", () => {
  it("can render custom-element markup without browser registration", () => {
    const html = renderToStaticMarkup(
      <WokwiVisual
        label="External LED"
        visual={{ kind: "led", tag: "wokwi-led", value: true, brightness: 1, color: "red", builtIn: false }}
      />
    );
    expect(html).toContain("<wokwi-led");
    expect(html).toContain('aria-label="External LED"');
  });

  it("renders an accessible fallback instead of an unknown visual", () => {
    const html = renderToStaticMarkup(
      <WokwiVisual label="Custom sensor" visual={{ kind: "fallback", tag: null, reason: "Visual-only pack not installed." }} />
    );
    expect(html).toContain("Visual preview unavailable");
    expect(html).toContain("Visual-only pack not installed.");
  });
});
