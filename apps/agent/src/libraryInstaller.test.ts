import { describe, expect, it, vi } from "vitest";
import { installExactLibraries } from "./libraryInstaller";

describe("exact library installer", () => {
  it("passes each validated Name@version spec as one argv item and reports what was installed", async () => {
    const run = vi.fn(async () => ({ stdout: "ok", stderr: "" }));

    await expect(installExactLibraries(["Servo@1.3.0", "Adafruit NeoPixel@1.15.5"], run)).resolves.toEqual({
      installed: ["Servo@1.3.0", "Adafruit NeoPixel@1.15.5"],
      results: [{ stdout: "ok", stderr: "" }, { stdout: "ok", stderr: "" }]
    });
    expect(run).toHaveBeenNthCalledWith(1, ["lib", "install", "Servo@1.3.0"], { timeout: 120_000 });
    expect(run).toHaveBeenNthCalledWith(2, ["lib", "install", "Adafruit NeoPixel@1.15.5"], { timeout: 120_000 });
  });
});
