import { describe, expect, it } from "vitest";
import {
  COMPILER_CONTRACT_VERSION,
  NATIVE_UNO_TOOLCHAIN_PROFILE,
  sha256Text,
  type FirmwareArtifact
} from "./compilerAdapter";
import {
  MAX_CACHED_FIRMWARE_ARTIFACTS,
  createFirmwareArtifactCache,
  firmwareArtifactCacheKey,
  type FirmwareArtifactCacheStorage
} from "./firmwareArtifactCache";

class MemoryCacheStorage implements FirmwareArtifactCacheStorage {
  readonly records = new Map<string, unknown>();
  readonly deleted: string[] = [];

  async get(key: string) {
    return this.records.get(key);
  }

  async set(key: string, value: unknown) {
    this.records.set(key, value);
  }

  async delete(key: string) {
    this.deleted.push(key);
    this.records.delete(key);
  }

  async entries() {
    return [...this.records].map(([key, value]) => ({ key, value }));
  }
}

const fqbn = "arduino:avr:uno";

async function artifactFor(source: string, requestId = "cache-test", libraries: Record<string, string> = {}) {
  const sourceHash = await sha256Text(source);
  const artifact: FirmwareArtifact = {
    contractVersion: COMPILER_CONTRACT_VERSION,
    requestId,
    format: "intel-hex",
    intelHex: ":020000000C945E\n:00000001FF\n",
    diagnostics: [],
    manifest: {
      sourceHash,
      fqbn,
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      core: "arduino:avr",
      coreVersion: "1.8.8",
      libraryVersions: libraries
    }
  };
  return artifact;
}

describe("firmware artifact cache", () => {
  it("round-trips the exact validated manifest identity by source hash and FQBN", async () => {
    const storage = new MemoryCacheStorage();
    const cache = createFirmwareArtifactCache(storage, { now: () => 100 });
    const source = "void setup() {}\nvoid loop() {}\n";
    const artifact = await artifactFor(source, "exact-artifact", { Servo: "1.3.0" });

    const libraries = [{ name: "Servo", version: "1.3.0" }];
    await expect(cache.store({ source, fqbn, libraries }, artifact)).resolves.toBe(true);
    const restored = await cache.restore({ source, fqbn, libraries: [{ name: "servo", version: "1.3.0" }] });

    expect(restored).toEqual(artifact);
    expect(restored?.manifest).toEqual(artifact.manifest);
    expect(storage.records.has(firmwareArtifactCacheKey(artifact.manifest.sourceHash, fqbn, libraries))).toBe(true);
  });

  it("deletes and ignores corrupt, stale, or dependency-mismatched records", async () => {
    const storage = new MemoryCacheStorage();
    const cache = createFirmwareArtifactCache(storage);
    const source = "void setup() {}\nvoid loop() { delay(1); }\n";
    const artifact = await artifactFor(source, "stale-test", { Servo: "1.3.0" });
    const libraries = [{ name: "Servo", version: "1.3.0" }];
    const key = firmwareArtifactCacheKey(artifact.manifest.sourceHash, fqbn, libraries);

    storage.records.set(key, { sourceHash: artifact.manifest.sourceHash, fqbn, savedAt: 1, artifact: { nope: true } });
    await expect(cache.restore({ source, fqbn, libraries })).resolves.toBeNull();
    expect(storage.deleted).toContain(key);

    await cache.store({ source, fqbn, libraries }, artifact);
    await expect(cache.restore({ source, fqbn, libraries: [] })).resolves.toBeNull();
    expect(storage.records.has(key)).toBe(true);
  });

  it("keys and validates catalog library versions so pin drift cannot restore old HEX", async () => {
    const storage = new MemoryCacheStorage();
    const cache = createFirmwareArtifactCache(storage);
    const source = "void setup() {}\nvoid loop() { delay(3); }\n";
    const artifact = await artifactFor(source, "servo-130", { Servo: "1.3.0" });
    const pinned = [{ name: "Servo", version: "1.3.0" }];
    const drifted = [{ name: "Servo", version: "1.3.1" }];

    await expect(cache.store({ source, fqbn, libraries: pinned }, artifact)).resolves.toBe(true);
    await expect(cache.restore({ source, fqbn, libraries: drifted })).resolves.toBeNull();
    expect(firmwareArtifactCacheKey(artifact.manifest.sourceHash, fqbn, pinned)).not.toBe(
      firmwareArtifactCacheKey(artifact.manifest.sourceHash, fqbn, drifted)
    );
  });

  it("stores stock and native firmware separately and restores only the requested profile", async () => {
    const storage = new MemoryCacheStorage();
    let now = 0;
    const cache = createFirmwareArtifactCache(storage, { now: () => ++now });
    const source = "void setup() {}\nvoid loop() {}\n";
    const stock = await artifactFor(source, "stock");
    const native = await artifactFor(source, "native");
    native.manifest.toolchainProfile = NATIVE_UNO_TOOLCHAIN_PROFILE;
    native.manifest.compilerVersion = "15.1.0";

    const input = { source, fqbn, libraries: [] };
    const stockLookup = { ...input, toolchainProfile: stock.manifest.toolchainProfile };
    const nativeLookup = { ...input, toolchainProfile: NATIVE_UNO_TOOLCHAIN_PROFILE };
    await expect(cache.store(stockLookup, stock)).resolves.toBe(true);
    await expect(cache.restore(nativeLookup)).resolves.toBeNull();
    await expect(cache.store(nativeLookup, stock)).resolves.toBe(false);
    await expect(cache.store(nativeLookup, native)).resolves.toBe(true);
    expect(storage.records.size).toBe(2);
    await expect(cache.restore(input)).resolves.toEqual(native);
    await expect(cache.restore(stockLookup)).resolves.toEqual(stock);
    await expect(cache.restore(nativeLookup)).resolves.toEqual(native);

    native.manifest.compilerVersion = stock.manifest.compilerVersion;
    await expect(cache.store(nativeLookup, native)).resolves.toBe(false);
  });

  it("refuses invalid or oversized artifacts and prunes the oldest entries", async () => {
    const storage = new MemoryCacheStorage();
    let now = 0;
    const cache = createFirmwareArtifactCache(storage, {
      now: () => ++now,
      maxRecordBytes: 1_024
    });
    const invalidSource = "void setup() {}\nvoid loop() {}\n";
    const invalid = await artifactFor(invalidSource, "invalid");
    invalid.manifest.sourceHash = "0".repeat(64);

    await expect(cache.store({ source: invalidSource, fqbn, libraries: [] }, invalid)).resolves.toBe(false);
    expect(storage.records.size).toBe(0);

    const oversizedSource = "void setup() { Serial.begin(9600); }\nvoid loop() {}\n";
    const oversized = await artifactFor(oversizedSource, "oversized");
    oversized.diagnostics = [{ severity: "info", message: "x".repeat(2_000) }];
    await expect(cache.store({ source: oversizedSource, fqbn, libraries: [] }, oversized)).resolves.toBe(false);

    const boundedCache = createFirmwareArtifactCache(storage, { now: () => ++now });
    for (let index = 0; index <= MAX_CACHED_FIRMWARE_ARTIFACTS; index += 1) {
      const source = `void setup() {}\nvoid loop() { delay(${index + 1}); }\n`;
      await boundedCache.store({ source, fqbn, libraries: [] }, await artifactFor(source, `entry-${index}`));
    }
    expect(storage.records.size).toBe(MAX_CACHED_FIRMWARE_ARTIFACTS);
    expect(
      [...storage.records.values()].some((record) => JSON.stringify(record).includes('"requestId":"entry-0"'))
    ).toBe(false);
  });

  it("falls back to a safe no-cache implementation when storage is unavailable or fails", async () => {
    const source = "void setup() {}\nvoid loop() {}\n";
    const artifact = await artifactFor(source);
    const cache = createFirmwareArtifactCache(undefined);

    await expect(cache.store({ source, fqbn, libraries: [] }, artifact)).resolves.toBe(false);
    await expect(cache.restore({ source, fqbn, libraries: [] })).resolves.toBeNull();
    await expect(cache.remove({ source, fqbn, libraries: [] })).resolves.toBeUndefined();
  });
});
