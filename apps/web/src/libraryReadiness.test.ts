import { describe, expect, it } from "vitest";
import type { LibraryDependency } from "@abl/block-schema";
import type { LocalAgentCompilerCapabilities } from "./compilerAdapter";
import {
  collectLibraryReadiness,
  libraryInstallSpecs,
  normalizeLibraryRequirements
} from "./libraryReadiness";

const installed: LocalAgentCompilerCapabilities = {
  contractVersion: "1.0.0",
  targets: [
    {
      fqbn: "arduino:avr:uno",
      toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      libraries: [
        { name: "Servo", version: "1.3.0" },
        { name: "DHT sensor library", version: "1.4.6" }
      ]
    }
  ]
};

const servo: LibraryDependency[] = [{ name: "Servo", installName: "Servo", version: "1.3.0" }];

describe("library readiness", () => {
  it("normalizes duplicate catalog metadata into exact Arduino Library Manager specs", () => {
    const requirements = normalizeLibraryRequirements([
      ...servo,
      { name: "Servo alias", installName: "servo", version: "1.3.0" },
      { name: "Adafruit NeoPixel", version: "1.15.5" }
    ]);

    expect(requirements).toEqual([
      { name: "Servo", version: "1.3.0" },
      { name: "Adafruit NeoPixel", version: "1.15.5" }
    ]);
    expect(libraryInstallSpecs(requirements)).toEqual(["Servo@1.3.0", "Adafruit NeoPixel@1.15.5"]);
  });

  it("marks an Uno library ready only when compiler.describe reports the catalog pin", () => {
    expect(collectLibraryReadiness({ fqbn: "arduino:avr:uno", dependencies: servo, discovery: "ready", capabilities: installed }))
      .toMatchObject({ status: "ready", ready: true, blocksCompile: false, detail: "Servo@1.3.0 is installed." });
  });

  it("distinguishes missing libraries from installed version mismatches", () => {
    const missing = collectLibraryReadiness({
      fqbn: "arduino:avr:uno",
      dependencies: [{ name: "Adafruit NeoPixel", version: "1.15.5" }],
      discovery: "ready",
      capabilities: installed
    });
    const mismatch = collectLibraryReadiness({
      fqbn: "arduino:avr:uno",
      dependencies: [{ name: "DHT sensor library", version: "1.4.7" }],
      discovery: "ready",
      capabilities: installed
    });

    expect(missing).toMatchObject({ status: "missing", ready: false, blocksCompile: true });
    expect(missing.detail).toContain("Adafruit NeoPixel@1.15.5 is not installed");
    expect(mismatch).toMatchObject({ status: "version-mismatch", ready: false, blocksCompile: true });
    expect(mismatch.detail).toContain("DHT sensor library needs 1.4.7; installed: 1.4.6");
  });

  it("blocks false Uno compile readiness while checking or when metadata is unpinned", () => {
    expect(collectLibraryReadiness({ fqbn: "arduino:avr:uno", dependencies: servo, discovery: "checking" }))
      .toMatchObject({ status: "checking", ready: false, blocksCompile: true });
    expect(collectLibraryReadiness({
      fqbn: "arduino:avr:uno",
      dependencies: [{ name: "Community Library" }],
      discovery: "ready",
      capabilities: installed
    })).toMatchObject({ status: "unpinned", ready: false, blocksCompile: true });
  });

  it("keeps the legacy non-Uno compile path explicit instead of claiming installed-version proof", () => {
    const pending = collectLibraryReadiness({ fqbn: "arduino:avr:nano", dependencies: servo, discovery: "idle" });
    const installedByAction = collectLibraryReadiness({
      fqbn: "arduino:avr:nano",
      dependencies: servo,
      discovery: "idle",
      legacyInstallConfirmed: true
    });

    expect(pending).toMatchObject({ status: "legacy-install", ready: false, blocksCompile: false });
    expect(pending.detail).toContain("will install Servo@1.3.0");
    expect(installedByAction).toMatchObject({ status: "legacy-ready", ready: true, blocksCompile: false });
    expect(installedByAction.detail).toContain("Arduino CLI accepted Servo@1.3.0");
  });
});
