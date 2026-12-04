import {
  NATIVE_UNO_TOOLCHAIN_PROFILE,
  sha256Text,
  validateFirmwareArtifact,
  type CompileRequest,
  type CompilerLibrary,
  type FirmwareArtifact
} from "./compilerAdapter";

const DATABASE_NAME = "arduino-blocks-lab-firmware";
const DATABASE_VERSION = 1;
const STORE_NAME = "artifacts";
const CACHE_RECORD_VERSION = 2 as const;

export const MAX_CACHED_FIRMWARE_ARTIFACTS = 6;
export const MAX_CACHED_FIRMWARE_RECORD_BYTES = 384 * 1024;

export type FirmwareArtifactCacheLookup = {
  source: string;
  fqbn: string;
  libraries: readonly CompilerLibrary[];
  toolchainProfile?: string;
};

export type FirmwareArtifactCacheRemoveInput = FirmwareArtifactCacheLookup;

export interface FirmwareArtifactCache {
  restore(input: FirmwareArtifactCacheLookup): Promise<FirmwareArtifact | null>;
  store(input: FirmwareArtifactCacheLookup, artifact: FirmwareArtifact): Promise<boolean>;
  remove(input: FirmwareArtifactCacheRemoveInput): Promise<void>;
}

export interface FirmwareArtifactCacheStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  entries(): Promise<readonly { key: string; value: unknown }[]>;
}

type CacheRecord = {
  version: typeof CACHE_RECORD_VERSION;
  key: string;
  sourceHash: string;
  fqbn: string;
  savedAt: number;
  artifact: FirmwareArtifact;
};

type CacheOptions = {
  maxEntries?: number;
  maxRecordBytes?: number;
  now?: () => number;
};

export function firmwareArtifactCacheKey(
  sourceHash: string,
  fqbn: string,
  libraries: readonly CompilerLibrary[],
  toolchainProfile?: string
) {
  const dependencyIdentity = normalizedLibraries(libraries)
    .map((library) => `${encodeURIComponent(library.name)}@${encodeURIComponent(library.version)}`)
    .join(",") || "none";
  const stockKey = `v2:${sourceHash}:${fqbn}:${dependencyIdentity}`;
  return toolchainProfile === NATIVE_UNO_TOOLCHAIN_PROFILE ? `${stockKey}:${toolchainProfile}` : stockKey;
}

export function createFirmwareArtifactCache(
  storage?: FirmwareArtifactCacheStorage,
  options: CacheOptions = {}
): FirmwareArtifactCache {
  const maxEntries = positiveInteger(options.maxEntries, MAX_CACHED_FIRMWARE_ARTIFACTS);
  const maxRecordBytes = positiveInteger(options.maxRecordBytes, MAX_CACHED_FIRMWARE_RECORD_BYTES);
  const now = options.now ?? Date.now;

  if (!storage) return noCacheFirmwareArtifactCache;

  return {
    async restore(input) {
      const sourceHash = await sha256Text(input.source);
      const profiles = input.toolchainProfile
        ? [input.toolchainProfile]
        : [undefined, NATIVE_UNO_TOOLCHAIN_PROFILE];
      const records: CacheRecord[] = [];

      for (const profile of profiles) {
        const key = firmwareArtifactCacheKey(sourceHash, input.fqbn, input.libraries, profile);
        let raw: unknown;
        try {
          raw = await storage.get(key);
        } catch {
          return null;
        }
        if (raw === undefined || raw === null) continue;
        const record = normalizeCacheRecord(raw, maxRecordBytes);
        try {
          if (
            !record || record.key !== key || record.sourceHash !== sourceHash || record.fqbn !== input.fqbn ||
            firmwareArtifactCacheKey(sourceHash, input.fqbn, input.libraries, record.artifact.manifest.toolchainProfile) !== key
          ) {
            throw new Error("Cached firmware record does not match its key.");
          }
          await validateArtifactForLookup(input, sourceHash, record.artifact);
          if (input.toolchainProfile && record.artifact.manifest.toolchainProfile !== input.toolchainProfile) continue;
          records.push(record);
        } catch {
          await safelyDelete(storage, key);
        }
      }

      const record = records.sort((left, right) => right.savedAt - left.savedAt)[0];
      if (!record) return null;
      try {
        await storage.set(record.key, { ...record, savedAt: now() });
      } catch {
        // Cache freshness is optional; a validated artifact can still be used.
      }
      return record.artifact;
    },

    async store(input, artifact) {
      const sourceHash = await sha256Text(input.source);
      try {
        await validateArtifactForLookup(input, sourceHash, artifact);
        if (input.toolchainProfile && artifact.manifest.toolchainProfile !== input.toolchainProfile) return false;
      } catch {
        return false;
      }

      const key = firmwareArtifactCacheKey(sourceHash, input.fqbn, input.libraries, artifact.manifest.toolchainProfile);
      const record = normalizeCacheRecord(
        {
          version: CACHE_RECORD_VERSION,
          key,
          sourceHash,
          fqbn: input.fqbn,
          savedAt: now(),
          artifact
        },
        maxRecordBytes
      );
      if (!record) return false;

      try {
        await storage.set(key, record);
        await pruneStorage(storage, maxEntries, maxRecordBytes);
        return true;
      } catch {
        await safelyDelete(storage, key);
        return false;
      }
    },

    async remove(input) {
      try {
        const sourceHash = await sha256Text(input.source);
        await storage.delete(firmwareArtifactCacheKey(sourceHash, input.fqbn, input.libraries, input.toolchainProfile));
        if (!input.toolchainProfile) {
          await storage.delete(firmwareArtifactCacheKey(sourceHash, input.fqbn, input.libraries, NATIVE_UNO_TOOLCHAIN_PROFILE));
        }
      } catch {
        // A cache is opportunistic and must never block the runtime.
      }
    }
  };
}

export function createIndexedDbFirmwareArtifactCache(
  factory: IDBFactory | undefined = browserIndexedDb()
): FirmwareArtifactCache {
  return createFirmwareArtifactCache(factory ? new IndexedDbFirmwareArtifactStorage(factory) : undefined);
}

const noCacheFirmwareArtifactCache: FirmwareArtifactCache = {
  async restore() {
    return null;
  },
  async store() {
    return false;
  },
  async remove() {
    // IndexedDB can be unavailable in private, restricted, or desktop contexts.
  }
};

async function validateArtifactForLookup(
  input: FirmwareArtifactCacheLookup,
  sourceHash: string,
  artifact: FirmwareArtifact
) {
  if (artifact.manifest.sourceHash !== sourceHash || artifact.manifest.fqbn !== input.fqbn) {
    throw new Error("Cached firmware does not match the current source and board.");
  }

  const libraries = Object.entries(artifact.manifest.libraryVersions).map(([name, version]) => ({ name, version }));
  const requiredLibraries = normalizedLibraries(input.libraries);
  const artifactLibraries = normalizedLibraries(libraries);
  if (
    requiredLibraries.length !== artifactLibraries.length ||
    requiredLibraries.some(
      (library, index) =>
        library.name !== artifactLibraries[index]?.name || library.version !== artifactLibraries[index]?.version
    )
  ) {
    throw new Error("Cached firmware dependencies do not match the current sketch.");
  }

  const request: CompileRequest = {
    contractVersion: artifact.contractVersion,
    requestId: artifact.requestId,
    source: input.source,
    sourceHash,
    fqbn: input.fqbn,
    libraries,
    toolchainProfile: artifact.manifest.toolchainProfile
  };
  validateFirmwareArtifact(request, artifact);
}

function normalizedLibraries(libraries: readonly CompilerLibrary[]) {
  return libraries
    .map((library) => ({ name: library.name.trim().toLocaleLowerCase(), version: library.version.trim() }))
    .sort((left, right) => left.name.localeCompare(right.name) || left.version.localeCompare(right.version));
}

function normalizeCacheRecord(value: unknown, maxRecordBytes: number): CacheRecord | null {
  const normalized = boundedJsonClone(value, maxRecordBytes);
  if (!isRecord(normalized)) return null;
  if (
    normalized.version !== CACHE_RECORD_VERSION ||
    typeof normalized.key !== "string" ||
    typeof normalized.sourceHash !== "string" ||
    typeof normalized.fqbn !== "string" ||
    typeof normalized.savedAt !== "number" ||
    !Number.isFinite(normalized.savedAt) ||
    normalized.savedAt < 0 ||
    !isRecord(normalized.artifact)
  ) {
    return null;
  }
  return normalized as CacheRecord;
}

function boundedJsonClone(value: unknown, maxBytes: number): unknown | null {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined || new TextEncoder().encode(serialized).byteLength > maxBytes) return null;
    return JSON.parse(serialized) as unknown;
  } catch {
    return null;
  }
}

async function pruneStorage(
  storage: FirmwareArtifactCacheStorage,
  maxEntries: number,
  maxRecordBytes: number
) {
  const entries = await storage.entries();
  const valid: Array<{ key: string; savedAt: number }> = [];
  for (const entry of entries) {
    const record = normalizeCacheRecord(entry.value, maxRecordBytes);
    if (!record || record.key !== entry.key) {
      await storage.delete(entry.key);
      continue;
    }
    valid.push({ key: entry.key, savedAt: record.savedAt });
  }
  valid.sort((left, right) => right.savedAt - left.savedAt || left.key.localeCompare(right.key));
  for (const entry of valid.slice(maxEntries)) await storage.delete(entry.key);
}

async function safelyDelete(storage: FirmwareArtifactCacheStorage, key: string) {
  try {
    await storage.delete(key);
  } catch {
    // Corrupt cache data is ignored even when the browser refuses cleanup.
  }
}

function positiveInteger(value: number | undefined, fallback: number) {
  return value !== undefined && Number.isInteger(value) && value > 0 ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function browserIndexedDb(): IDBFactory | undefined {
  try {
    return globalThis.indexedDB;
  } catch {
    return undefined;
  }
}

class IndexedDbFirmwareArtifactStorage implements FirmwareArtifactCacheStorage {
  private databasePromise?: Promise<IDBDatabase>;

  constructor(private readonly factory: IDBFactory) {}

  async get(key: string) {
    const database = await this.database();
    const transaction = database.transaction(STORE_NAME, "readonly");
    const [result] = await Promise.all([
      idbRequest(transaction.objectStore(STORE_NAME).get(key)),
      transactionCompletion(transaction)
    ]);
    return result;
  }

  async set(key: string, value: unknown) {
    const database = await this.database();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    await Promise.all([
      idbRequest(transaction.objectStore(STORE_NAME).put(value, key)),
      transactionCompletion(transaction)
    ]);
  }

  async delete(key: string) {
    const database = await this.database();
    const transaction = database.transaction(STORE_NAME, "readwrite");
    await Promise.all([
      idbRequest(transaction.objectStore(STORE_NAME).delete(key)),
      transactionCompletion(transaction)
    ]);
  }

  async entries() {
    const database = await this.database();
    const transaction = database.transaction(STORE_NAME, "readonly");
    const store = transaction.objectStore(STORE_NAME);
    const [keys, values] = await Promise.all([
      idbRequest(store.getAllKeys()),
      idbRequest(store.getAll()),
      transactionCompletion(transaction)
    ]);
    return keys.flatMap((key, index) => typeof key === "string" ? [{ key, value: values[index] }] : []);
  }

  private database() {
    this.databasePromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = this.factory.open(DATABASE_NAME, DATABASE_VERSION);
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
      };
      request.onerror = () => reject(request.error ?? new Error("Firmware cache database could not be opened."));
      request.onblocked = () => reject(new Error("Firmware cache database upgrade is blocked."));
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
    });
    return this.databasePromise;
  }
}

function idbRequest<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Firmware cache request failed."));
  });
}

function transactionCompletion(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Firmware cache transaction failed."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Firmware cache transaction was aborted."));
  });
}

// Keep singleton construction below the IndexedDB storage class. Browsers expose
// indexedDB during module evaluation, so eager construction above the class would
// otherwise cross the class temporal dead zone.
export const defaultFirmwareArtifactCache = createIndexedDbFirmwareArtifactCache();
