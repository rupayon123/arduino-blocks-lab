import { describe, expect, it, vi } from "vitest";
import { registerWokwiElements } from "./wokwiElements";

describe("registerWokwiElements", () => {
  it("stays inert when custom elements are unavailable", async () => {
    await expect(registerWokwiElements({ registry: undefined })).resolves.toBe(false);
  });

  it("loads and waits for the locally registered visual elements", async () => {
    let registered = false;
    const elementConstructor = class WokwiLed {} as unknown as CustomElementConstructor;
    const registry = {
      get: vi.fn(() => (registered ? elementConstructor : undefined)),
      whenDefined: vi.fn(async () => elementConstructor)
    };
    const load = vi.fn(async () => {
      registered = true;
    });

    await expect(registerWokwiElements({ registry, load })).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(registry.whenDefined).toHaveBeenCalledWith("wokwi-led");
  });
});
