import { beforeEach, describe, expect, it, vi } from "vitest";

type MonacoApi = typeof import("monaco-editor/esm/vs/editor/editor.api.js");

describe("local-only Monaco loader", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("resolves only the explicitly configured bundled Monaco API", async () => {
    const loader = (await import("./localMonacoLoader")).default;
    const monaco = { editor: {}, languages: {}, Uri: {} } as unknown as MonacoApi;

    loader.config({ monaco });

    await expect(loader.init()).resolves.toBe(monaco);
    expect(loader.__getMonacoInstance()).toBe(monaco);
  });

  it("fails closed before local Monaco is configured", async () => {
    const loader = (await import("./localMonacoLoader")).default;

    await expect(loader.init()).rejects.toThrow("bundled Monaco API");
    expect(loader.__getMonacoInstance()).toBeNull();
  });
});
