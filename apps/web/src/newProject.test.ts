import { describe, expect, it } from "vitest";
import { createBlankProject } from "./newProject";

describe("createBlankProject", () => {
  it("creates an honest empty Uno project instead of silently cloning Blink", () => {
    expect(createBlankProject()).toEqual({
      schemaVersion: "2.0.0",
      name: "Project 1",
      boardId: "arduino-uno",
      components: [],
      program: [],
      nets: []
    });
  });

  it("accepts the chosen name and board", () => {
    expect(createBlankProject("My build", "arduino-nano")).toMatchObject({
      name: "My build",
      boardId: "arduino-nano"
    });
  });
});
