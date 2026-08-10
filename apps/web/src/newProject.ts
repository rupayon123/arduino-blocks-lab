import type { ProjectDocument } from "@abl/block-schema";

export function createBlankProject(name = "Project 1", boardId = "arduino-uno"): ProjectDocument {
  return {
    schemaVersion: "2.0.0",
    name,
    boardId,
    components: [],
    program: [],
    nets: []
  };
}
