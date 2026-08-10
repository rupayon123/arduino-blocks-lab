import { afterEach, describe, expect, it, vi } from "vitest";

describe("firmware artifact cache browser bootstrap", () => {
  it("loads safely when IndexedDB is present during module evaluation", async () => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", { open: vi.fn() });

    const module = await import("./firmwareArtifactCache");

    expect(module.defaultFirmwareArtifactCache).toMatchObject({
      restore: expect.any(Function),
      store: expect.any(Function),
      remove: expect.any(Function)
    });
  });

  it("loads with the no-cache fallback when browser storage access is blocked", async () => {
    vi.resetModules();
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      get() {
        throw new DOMException("Storage is blocked", "SecurityError");
      }
    });
    try {
      const module = await import("./firmwareArtifactCache");
      await expect(module.defaultFirmwareArtifactCache.restore({
        source: "void setup() {}\nvoid loop() {}\n",
        fqbn: "arduino:avr:uno",
        libraries: []
      })).resolves.toBeNull();
    } finally {
      delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    }
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
