import { describe, expect, it } from "vitest";
import { MemoryStorageGateway } from "./memoryStorage";
import {
  extensionPacksStorageKey,
  loadAppPreferences,
  missionProgressStorageKey,
  themePreferenceStorageKey
} from "./appPreferences";

describe("loadAppPreferences", () => {
  it("hydrates portable preferences through the storage gateway", async () => {
    const storage = new MemoryStorageGateway({
      [missionProgressStorageKey]: JSON.stringify({ blink: true, invalid: "yes" }),
      [extensionPacksStorageKey]: "[]",
      [themePreferenceStorageKey]: "dark"
    });

    const preferences = await loadAppPreferences(storage);

    expect(preferences.missionProgress).toEqual({ blink: true });
    expect(preferences.extensionPacks).toEqual([]);
    expect(preferences.themePreference).toBe("dark");
    expect(preferences.warnings).toEqual([]);
  });

  it("recovers from corrupt mission progress", async () => {
    const storage = new MemoryStorageGateway({ [missionProgressStorageKey]: "[not-json" });

    const preferences = await loadAppPreferences(storage);

    expect(preferences.missionProgress).toEqual({});
    expect(preferences.themePreference).toBe("light");
    expect(preferences.warnings[0]).toContain("Mission progress was reset");
  });
});
