import { parseStoredExtensionPacks, type ImportedExtensionPack } from "../extensionPacks";
import { parseThemePreference, type ThemePreference } from "../theme";
import type { StorageGateway } from "./contracts";

export const missionProgressStorageKey = "abl.missionProgress.v1";
export const extensionPacksStorageKey = "abl.extensionPacks.v1";
export const themePreferenceStorageKey = "abl.themePreference.v1";

export type AppPreferences = {
  missionProgress: Record<string, boolean>;
  extensionPacks: ImportedExtensionPack[];
  themePreference: ThemePreference;
  warnings: string[];
};

async function safeRead(storage: StorageGateway, key: string, warnings: string[]) {
  try {
    return await storage.getItem(key);
  } catch (error) {
    warnings.push(`Could not read ${key}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function parseMissionProgress(raw: string | null, warnings: string[]) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("expected an object");
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  } catch (error) {
    warnings.push(`Mission progress was reset: ${error instanceof Error ? error.message : String(error)}`);
    return {};
  }
}

export async function loadAppPreferences(storage: StorageGateway): Promise<AppPreferences> {
  const warnings: string[] = [];
  const [missionRaw, packsRaw, themeRaw] = await Promise.all([
    safeRead(storage, missionProgressStorageKey, warnings),
    safeRead(storage, extensionPacksStorageKey, warnings),
    safeRead(storage, themePreferenceStorageKey, warnings)
  ]);

  return {
    missionProgress: parseMissionProgress(missionRaw, warnings),
    extensionPacks: parseStoredExtensionPacks(packsRaw),
    themePreference: parseThemePreference(themeRaw),
    warnings
  };
}
