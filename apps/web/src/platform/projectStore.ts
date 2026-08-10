import type { ProjectDocument } from "@abl/block-schema";
import { parseStoredProject, parseStoredProjectResult, serializeProject, type ProjectParseResult } from "../projectStorage";
import type { StorageGateway } from "./contracts";

export const currentProjectStorageKey = "abl.currentProject.v1";
export const projectRecoveryStorageKey = `${currentProjectStorageKey}.recovery`;

export type ProjectLoadResult = ProjectParseResult & {
  hadStoredValue: boolean;
  recoverySaved: boolean;
};

export interface ProjectStore {
  load(): Promise<ProjectDocument | undefined>;
  save(project: ProjectDocument): Promise<void>;
  clear(): Promise<void>;
}

export class StorageProjectStore implements ProjectStore {
  constructor(
    private readonly storage: StorageGateway,
    private readonly key = currentProjectStorageKey
  ) {}

  async load() {
    return parseStoredProject(await this.storage.getItem(this.key));
  }

  async loadResult(): Promise<ProjectLoadResult> {
    const raw = await this.storage.getItem(this.key);
    const result = parseStoredProjectResult(raw);
    let recoverySaved = false;
    if (raw !== null && result.status === "invalid") {
      await this.storage.setItem(projectRecoveryStorageKey, raw);
      recoverySaved = true;
    }
    return { ...result, hadStoredValue: raw !== null, recoverySaved };
  }

  async save(project: ProjectDocument) {
    await this.storage.setItem(this.key, serializeProject(project));
  }

  async clear() {
    await this.storage.removeItem(this.key);
  }
}

/**
 * Keeps asynchronous native writes in user-action order. A failed write is
 * reported to its caller but does not poison later autosaves.
 */
export class OrderedProjectStore implements ProjectStore {
  private saveQueue: Promise<void> = Promise.resolve();

  constructor(private readonly delegate: ProjectStore) {}

  load() {
    return this.delegate.load();
  }

  save(project: ProjectDocument) {
    const snapshot = structuredClone(project);
    const saveSnapshot = () => this.delegate.save(snapshot);
    const write = this.saveQueue.then(saveSnapshot, saveSnapshot);
    this.saveQueue = write;
    return write;
  }

  async clear() {
    await this.saveQueue.catch(() => undefined);
    await this.delegate.clear();
  }
}
