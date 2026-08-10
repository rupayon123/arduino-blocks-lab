import { starterProjects } from "@abl/catalog";
import { describe, expect, it } from "vitest";
import { MemoryStorageGateway } from "./memoryStorage";
import {
  OrderedProjectStore,
  StorageProjectStore,
  currentProjectStorageKey,
  projectRecoveryStorageKey,
  type ProjectStore
} from "./projectStore";

describe("StorageProjectStore", () => {
  it("round-trips a project through the platform storage contract", async () => {
    const storage = new MemoryStorageGateway();
    const projects = new StorageProjectStore(storage);

    await projects.save(starterProjects.blink);

    const raw = await storage.getItem(currentProjectStorageKey);
    expect(raw).toContain('"schemaVersion":"2.0.0"');
    expect((await projects.load())?.name).toBe(starterProjects.blink.name);
  });

  it("returns undefined for corrupt platform storage and can clear it", async () => {
    const storage = new MemoryStorageGateway({ [currentProjectStorageKey]: "not-json" });
    const projects = new StorageProjectStore(storage);

    expect(await projects.load()).toBeUndefined();
    await projects.clear();
    expect(await storage.getItem(currentProjectStorageKey)).toBeNull();
  });

  it("preserves corrupt data before the app recovers", async () => {
    const storage = new MemoryStorageGateway({ [currentProjectStorageKey]: "not-json" });
    const projects = new StorageProjectStore(storage);

    const result = await projects.loadResult();

    expect(result.status).toBe("invalid");
    expect(result.hadStoredValue).toBe(true);
    expect(result.recoverySaved).toBe(true);
    expect(await storage.getItem(projectRecoveryStorageKey)).toBe("not-json");
  });

  it("does not modify a project created by a newer app version", async () => {
    const raw = JSON.stringify({ schemaVersion: "99.0.0", name: "Future", boardId: "arduino-uno" });
    const storage = new MemoryStorageGateway({ [currentProjectStorageKey]: raw });
    const projects = new StorageProjectStore(storage);

    const result = await projects.loadResult();

    expect(result.status).toBe("unsupported-version");
    expect(result.recoverySaved).toBe(false);
    expect(await storage.getItem(currentProjectStorageKey)).toBe(raw);
  });
});

describe("OrderedProjectStore", () => {
  it("serializes saves and keeps the newest project last", async () => {
    const pending: Array<() => void> = [];
    const saved: string[] = [];
    const delegate: ProjectStore = {
      load: async () => undefined,
      clear: async () => undefined,
      save: async (project) => {
        await new Promise<void>((resolve) => pending.push(resolve));
        saved.push(project.name);
      }
    };
    const projects = new OrderedProjectStore(delegate);

    const first = projects.save({ ...starterProjects.blink, name: "First" });
    const second = projects.save({ ...starterProjects.blink, name: "Second" });
    await Promise.resolve();
    expect(pending).toHaveLength(1);
    pending.shift()?.();
    await first;
    await Promise.resolve();
    expect(pending).toHaveLength(1);
    pending.shift()?.();
    await second;

    expect(saved).toEqual(["First", "Second"]);
  });

  it("recovers the queue after a failed save", async () => {
    let attempt = 0;
    const saved: string[] = [];
    const delegate: ProjectStore = {
      load: async () => undefined,
      clear: async () => undefined,
      save: async (project) => {
        attempt += 1;
        if (attempt === 1) throw new Error("quota");
        saved.push(project.name);
      }
    };
    const projects = new OrderedProjectStore(delegate);

    await expect(projects.save({ ...starterProjects.blink, name: "Failed" })).rejects.toThrow("quota");
    await expect(projects.save({ ...starterProjects.blink, name: "Recovered" })).resolves.toBeUndefined();
    expect(saved).toEqual(["Recovered"]);
  });
});
