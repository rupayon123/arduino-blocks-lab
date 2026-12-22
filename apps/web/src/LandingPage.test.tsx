import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LandingPage from "./LandingPage";

const requiredProps = {
  projectName: "Saved Blink",
  projectBoard: { id: "arduino-nano", label: "Arduino Nano" },
  onStart: () => undefined,
  onOpenLessons: () => undefined
};

describe("LandingPage", () => {
  it("starts with the built-in Uno LED lesson", () => {
    const html = renderToStaticMarkup(<LandingPage {...requiredProps} />);

    expect(html).toContain("Start with Blink");
    expect(html).toContain("Browse lessons");
    expect(html).toContain('href="https://rupayon-mission-control.rupayon123.chatgpt.site/report?project=arduino-blocks-lab&amp;source=web"');
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain("Continue my project");
    expect(html.match(/class="landing-primary"/g)).toHaveLength(1);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).toContain("wokwi-arduino-uno");
    expect(html).toContain("Digital pin 13");
    expect(html).toContain("Quick Preview");
  });

  it("tags feedback from the native workbench as macOS", () => {
    const html = renderToStaticMarkup(<LandingPage {...requiredProps} isDesktopApp />);

    expect(html).toContain('href="https://rupayon-mission-control.rupayon123.chatgpt.site/report?project=arduino-blocks-lab&amp;source=macos"');
    expect(html).toContain('target="_blank"');
    expect(html).not.toContain('aria-haspopup="dialog"');
  });

  it("makes continuing the primary action when a saved project exists", () => {
    const html = renderToStaticMarkup(<LandingPage {...requiredProps} onResume={() => undefined} />);

    expect(html).toContain("Saved Blink");
    expect(html).toContain("wokwi-arduino-nano");
    expect(html).toContain("Continue my project");
    expect(html).toContain("Start another project");
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html.match(/class="landing-primary"/g)).toHaveLength(1);
    expect(html).toMatch(/class="landing-primary"[^>]*>.*Continue my project/s);
  });
});
