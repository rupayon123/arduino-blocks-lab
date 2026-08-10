import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import WorkspaceFlowNav from "./WorkspaceFlowNav";

describe("WorkspaceFlowNav", () => {
  it("renders the complete workflow with one current step", () => {
    const html = renderToStaticMarkup(<WorkspaceFlowNav currentStep="wire" onNavigate={() => undefined} />);

    expect(html).toContain('aria-label="Project workflow"');
    expect(html).toContain('aria-current="step"');
    expect(html.match(/<button/g)).toHaveLength(5);
    expect(html).toContain("Start");
    expect(html).toContain("Build");
    expect(html).toContain("Wire");
    expect(html).toContain("Test");
    expect(html).toContain("Upload");
  });
});
