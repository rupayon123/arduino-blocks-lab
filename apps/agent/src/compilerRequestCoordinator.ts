import { createHash } from "node:crypto";
import {
  CompilerBridgeError,
  type FirmwareArtifact,
  type FirmwareCompileRequest
} from "./compilerBridge";

export const COMPILER_REQUEST_CACHE_MAX_ENTRIES = 64;
export const COMPILER_REQUEST_CACHE_TTL_MS = 5 * 60_000;

type Clock = () => number;

export type CompilerRequestCoordinatorOptions = {
  maxEntries?: number;
  ttlMs?: number;
  clock?: Clock;
};

type RequestEntry = {
  key: string;
  fingerprint: string;
  controller: AbortController;
  promise: Promise<FirmwareArtifact>;
  waiters: Set<symbol>;
  state: "pending" | "completed";
  completedAt?: number;
  expiresAt?: number;
};

type ExecuteOptions = {
  signal?: AbortSignal;
};

type NativeCompile = (signal: AbortSignal) => Promise<FirmwareArtifact>;

function cancelledError() {
  return new CompilerBridgeError("REQUEST_CANCELLED", "Firmware compilation was cancelled.", 408);
}

function requestFingerprint(request: FirmwareCompileRequest): string {
  const sourceDigest = createHash("sha256").update(request.source, "utf8").digest("hex");
  const libraries = [...request.libraries]
    .map((library) => ({ name: library.name, version: library.version }))
    .sort((left, right) => {
      const byName = left.name.toLocaleLowerCase().localeCompare(right.name.toLocaleLowerCase());
      return byName || left.version.localeCompare(right.version) || left.name.localeCompare(right.name);
    });
  return createHash("sha256")
    .update(
      JSON.stringify({
        contractVersion: request.contractVersion,
        sourceDigest,
        sourceHash: request.sourceHash,
        fqbn: request.fqbn,
        libraries,
        toolchainProfile: request.toolchainProfile
      }),
      "utf8"
    )
    .digest("hex");
}

/**
 * Coalesces only identical compile requests within one authenticated session.
 * Successful artifacts are retained briefly; source is represented only by a
 * digest and is never stored in the cache entry.
 */
export class CompilerRequestCoordinator {
  private readonly entries = new Map<string, RequestEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly clock: Clock;

  constructor(options: CompilerRequestCoordinatorOptions = {}) {
    this.maxEntries = options.maxEntries ?? COMPILER_REQUEST_CACHE_MAX_ENTRIES;
    this.ttlMs = options.ttlMs ?? COMPILER_REQUEST_CACHE_TTL_MS;
    this.clock = options.clock ?? Date.now;
    if (!Number.isInteger(this.maxEntries) || this.maxEntries < 1 || this.maxEntries > 256) {
      throw new RangeError("Compiler request cache entries must be from 1 through 256.");
    }
    if (!Number.isInteger(this.ttlMs) || this.ttlMs < 1 || this.ttlMs > 30 * 60_000) {
      throw new RangeError("Compiler request cache TTL must be from 1 ms through 30 minutes.");
    }
  }

  async execute(
    sessionId: string,
    request: FirmwareCompileRequest,
    options: ExecuteOptions,
    nativeCompile: NativeCompile
  ): Promise<FirmwareArtifact> {
    if (options.signal?.aborted) throw cancelledError();
    if (!sessionId || sessionId.length > 256 || sessionId.includes("\0")) {
      throw new CompilerBridgeError("INVALID_REQUEST", "Compiler request session identity is invalid.", 400);
    }

    this.pruneExpired();
    const key = `${sessionId}\0${request.requestId}`;
    const fingerprint = requestFingerprint(request);
    const existing = this.entries.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new CompilerBridgeError(
          "INVALID_REQUEST",
          "This compile request ID was already used for different source or toolchain inputs in this session.",
          409
        );
      }
      return this.waitFor(existing, options.signal);
    }

    this.makeCapacity();
    const controller = new AbortController();
    const entry: RequestEntry = {
      key,
      fingerprint,
      controller,
      promise: undefined as unknown as Promise<FirmwareArtifact>,
      waiters: new Set(),
      state: "pending"
    };
    this.entries.set(key, entry);
    entry.promise = Promise.resolve()
      .then(() => nativeCompile(controller.signal))
      .then(
        (artifact) => {
          if (this.entries.get(key) === entry) {
            const completedAt = this.clock();
            entry.state = "completed";
            entry.completedAt = completedAt;
            entry.expiresAt = completedAt + this.ttlMs;
          }
          return artifact;
        },
        (error: unknown) => {
          if (this.entries.get(key) === entry) this.entries.delete(key);
          throw error;
        }
      );
    return this.waitFor(entry, options.signal);
  }

  private waitFor(entry: RequestEntry, signal?: AbortSignal): Promise<FirmwareArtifact> {
    if (signal?.aborted) return Promise.reject(cancelledError());
    if (entry.state === "completed") return entry.promise;

    const waiter = Symbol("compiler-request-waiter");
    entry.waiters.add(waiter);
    return new Promise<FirmwareArtifact>((resolve, reject) => {
      let settled = false;
      const cleanup = () => signal?.removeEventListener("abort", abort);
      const release = () => {
        entry.waiters.delete(waiter);
        if (entry.state === "pending" && entry.waiters.size === 0) {
          if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
          entry.controller.abort();
        }
      };
      const abort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        release();
        reject(cancelledError());
      };
      signal?.addEventListener("abort", abort, { once: true });
      entry.promise.then(
        (artifact) => {
          if (settled) return;
          settled = true;
          cleanup();
          release();
          resolve(artifact);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          release();
          reject(error);
        }
      );
    });
  }

  private pruneExpired() {
    const now = this.clock();
    for (const [key, entry] of this.entries) {
      if (entry.state === "completed" && entry.expiresAt !== undefined && entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }

  private makeCapacity() {
    while (this.entries.size >= this.maxEntries) {
      let oldest: RequestEntry | undefined;
      for (const entry of this.entries.values()) {
        if (entry.state !== "completed") continue;
        if (!oldest || (entry.completedAt ?? 0) < (oldest.completedAt ?? 0)) oldest = entry;
      }
      if (!oldest) {
        throw new CompilerBridgeError(
          "COMPILER_OUTPUT_LIMIT",
          "Too many distinct firmware compilation requests are already in progress.",
          429,
          true
        );
      }
      this.entries.delete(oldest.key);
    }
  }
}
