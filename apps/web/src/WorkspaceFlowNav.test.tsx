import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import WorkspaceFlowNav from "./WorkspaceFlowNav";

describe("WorkspaceFlowNav", () => {
  it("groups Circuit under Build alongside Test and Upload", () => {
    const html = renderToStaticMarkup(<WorkspaceFlowNav currentStep="wire" onNavigate={() => undefined} />);

    expect(html).toContain('aria-label="Project workflow"');
    expect(html).toMatch(/aria-current="step"[^>]*>.*?<\/svg>Build<\/button>/s);
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain("Build");
    expect(html).toContain("Test");
    expect(html).toContain("Upload");
  });
});
