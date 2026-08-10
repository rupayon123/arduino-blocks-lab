import { describe, expect, it } from "vitest";
import { boards } from "@abl/catalog";
import { boardForFqbn, fqbnForBoard, resolveBoardTarget } from "./boardTarget";

describe("board target synchronization", () => {
  it("loads the FQBN belonging to the project's board", () => {
    expect(fqbnForBoard("arduino-nano", boards)).toBe("arduino:avr:nano");
    expect(fqbnForBoard("arduino-mega", boards)).toBe("arduino:avr:mega");
  });

  it("matches detected FQBNs to their catalog board", () => {
    expect(resolveBoardTarget("arduino-uno", " arduino:avr:mega ", boards)).toEqual({
      boardId: "arduino-mega",
      fqbn: "arduino:avr:mega"
    });
    expect(boardForFqbn("ARDUINO:AVR:NANO", boards)?.id).toBe("arduino-nano");
    expect(boardForFqbn("arduino:avr:nano:cpu=atmega328old", boards)?.id).toBe("arduino-nano");
    expect(resolveBoardTarget("arduino-uno", "arduino:avr:nano:cpu=atmega328old", boards)).toEqual({
      boardId: "arduino-nano",
      fqbn: "arduino:avr:nano:cpu=atmega328old"
    });
  });

  it("retains the project board for a custom upload target", () => {
    expect(resolveBoardTarget("arduino-uno", "vendor:architecture:custom", boards)).toEqual({
      boardId: "arduino-uno",
      fqbn: "vendor:architecture:custom"
    });
  });

  it("falls back to the selected project board when the FQBN is empty", () => {
    expect(resolveBoardTarget("arduino-nano", "", boards)).toEqual({
      boardId: "arduino-nano",
      fqbn: "arduino:avr:nano"
    });
  });
});
