import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LandingPage from "./LandingPage";

const requiredProps = {
  boardCount: 3,
  componentCount: 12,
  lessonCount: 5,
  onStart: () => undefined,
  onOpenLessons: () => undefined
};

describe("LandingPage", () => {
  it("presents one human-first Arduino project path without decorative hardware art", () => {
    const html = renderToStaticMarkup(<LandingPage {...requiredProps} />);

    expect(html).toContain("Build your first Arduino");
    expect(html).toContain("Start with Blink");
    expect(html).toContain("Browse lessons");
    expect(html).not.toContain("Resume project");
    expect(html.match(/class="landing-primary"/g)).toHaveLength(1);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).toContain('aria-label="First project preview"');
    expect(html).toContain("Blink the built-in LED");
    expect(html).toContain("About 10 minutes");
    expect(html).toContain('aria-label="Project workflow"');
    expect(html).toContain("1. Build.");
    expect(html).toContain("2. Wire.");
    expect(html).toContain("3. Test.");
    expect(html).toContain("4. Upload.");
    expect(html).not.toContain("landing-workbench");
    expect(html).not.toContain("bench-board");
    expect(html).not.toContain("Open code workspace");
    expect(html).not.toContain("Circuit Studio");
  });

  it("makes continuing the primary action when a saved project exists", () => {
    const html = renderToStaticMarkup(<LandingPage {...requiredProps} onResume={() => undefined} />);

    expect(html).toContain("Continue my project");
    expect(html).toContain("Start another project");
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html.match(/class="landing-primary"/g)).toHaveLength(1);
    expect(html).toMatch(/class="landing-primary"[^>]*>.*Continue my project/s);
  });
});
