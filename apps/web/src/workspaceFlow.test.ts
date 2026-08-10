import { describe, expect, it } from "vitest";
import {
  closeAuxiliaryView,
  createWorkspaceFlow,
  initialFlowForLegacyMode,
  legacyModeForFlow,
  navigateWorkspaceStep,
  nextWorkspaceStep,
  openAuxiliaryView,
  previousWorkspaceStep,
  workspaceSteps
} from "./workspaceFlow";

describe("workspace flow", () => {
  it("keeps the beginner journey in one stable order", () => {
    expect(workspaceSteps).toEqual(["start", "build", "wire", "test", "upload"]);
    expect(nextWorkspaceStep("start")).toBe("build");
    expect(nextWorkspaceStep("upload")).toBe("upload");
    expect(previousWorkspaceStep("upload")).toBe("test");
    expect(previousWorkspaceStep("start")).toBe("start");
  });

  it("returns from an auxiliary view to the originating workflow step", () => {
    const test = createWorkspaceFlow("test");
    const code = openAuxiliaryView(test, "code");

    expect(code.returnStep).toBe("test");
    expect(legacyModeForFlow(code)).toBe("code");
    expect(closeAuxiliaryView(code)).toEqual(test);
  });

  it("clears auxiliary content when navigating to a workflow step", () => {
    const lessons = openAuxiliaryView(createWorkspaceFlow("start"), "lessons");
    expect(navigateWorkspaceStep(lessons, "build")).toEqual(createWorkspaceFlow("build"));
  });

  it("maps the new flow onto the legacy views during the incremental migration", () => {
    expect(legacyModeForFlow(createWorkspaceFlow("build"))).toBe("blocks");
    expect(legacyModeForFlow(createWorkspaceFlow("wire"))).toBe("circuit");
    expect(legacyModeForFlow(createWorkspaceFlow("test"))).toBe("circuit");
    expect(initialFlowForLegacyMode("blocks")).toEqual(createWorkspaceFlow("build"));
    expect(initialFlowForLegacyMode("circuit")).toEqual(createWorkspaceFlow("wire"));
    expect(initialFlowForLegacyMode("code").auxiliaryView).toBe("code");
    expect(initialFlowForLegacyMode("lessons").auxiliaryView).toBe("lessons");
  });
});
