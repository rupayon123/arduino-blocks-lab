import { describe, expect, it } from "vitest";
import { collectUploadReadiness } from "./uploadReadiness";
import { isDesktopAppUrl } from "./desktopArduinoSetup";
import type { LibraryReadiness } from "./libraryReadiness";
import type { WiringDiagnostic } from "./wiringDiagnostics";

const cliStatus = { available: true, cli: "arduino-cli" };
const noLibraries: LibraryReadiness = {
  status: "not-required",
  ready: true,
  blocksCompile: false,
  requirements: [],
  installSpecs: [],
  detail: "No external libraries needed."
};

function readiness(overrides: Partial<Parameters<typeof collectUploadReadiness>[0]> = {}) {
  return collectUploadReadiness({
    agentOnline: true,
    cliStatus,
    packageIndexNeeded: false,
    packageIndexReady: true,
    packageIndexLabel: "Arduino",
    fqbn: "arduino:avr:uno",
    core: "arduino:avr",
    coreReady: false,
    unoCompiler: { ready: true, detail: "Compiler check passed." },
    selectedPort: "/dev/cu.usbmodem101",
    libraryReadiness: noLibraries,
    wiringDiagnostics: [],
    ...overrides
  });
}

function diagnostic(severity: WiringDiagnostic["severity"]): WiringDiagnostic {
  return {
    severity,
    title: `${severity} test`,
    message: "Test diagnostic"
  };
}

describe("collectUploadReadiness", () => {
  it("does not tell packaged desktop users to start an agent manually", () => {
    const desktopExperience = isDesktopAppUrl("abl://app/#workspace") ? "desktop" : "web";
    const desktop = readiness({ experience: desktopExperience, agentOnline: false, cliStatus: null });
    const web = readiness({ experience: "web", agentOnline: false, cliStatus: null });
    const desktopHardwareCopy = desktop.items
      .filter((item) => item.id === "agent" || item.id === "cli")
      .map((item) => `${item.label}: ${item.detail}`)
      .join("\n");

    expect(desktopHardwareCopy).not.toMatch(/npm|node\.?js|terminal|arduino_cli_path|install arduino cli|(?:start|run) (?:the )?(?:local |desktop )?agent/i);
    expect(desktopHardwareCopy).toContain("Arduino Blocks Lab");
    expect(web.items.find((item) => item.id === "agent")?.detail).toBe("Start the desktop agent before compiling or uploading.");
    expect(web.items.find((item) => item.id === "cli")?.detail).toBe("Waiting for the local agent.");
  });

  it("blocks compile and upload when the local agent is offline", () => {
    const result = readiness({ agentOnline: false, cliStatus: null });

    expect(result.title).toBe("Setup needed");
    expect(result.readyToCompile).toBe(false);
    expect(result.readyToUpload).toBe(false);
    expect(result.items.find((item) => item.id === "agent")?.state).toBe("blocked");
  });

  it("allows compile but blocks upload when no port is selected", () => {
    const result = readiness({ selectedPort: "" });

    expect(result.title).toBe("Ready to compile");
    expect(result.readyToCompile).toBe(true);
    expect(result.readyToUpload).toBe(false);
    expect(result.items.find((item) => item.id === "port")?.state).toBe("blocked");
  });

  it("shows an unprepared board core without blocking compile", () => {
    const result = readiness({ coreReady: false });

    expect(result.readyToCompile).toBe(true);
    expect(result.items.find((item) => item.id === "core")?.state).toBe("info");
  });

  it("blocks a no-library Uno sketch until the executable compiler check passes", () => {
    const result = readiness({
      coreReady: true,
      unoCompiler: { ready: false, detail: "The Uno compiler could not run its setup check." }
    });
    expect(result.readyToCompile).toBe(false);
    expect(result.readyToUpload).toBe(false);
    expect(result.items.find((item) => item.id === "compiler")).toMatchObject({
      state: "blocked",
      detail: "The Uno compiler could not run its setup check."
    });
  });

  it("blocks compile until a required third-party package index is configured", () => {
    const result = readiness({
      packageIndexNeeded: true,
      packageIndexReady: false,
      packageIndexLabel: "ESP32",
      fqbn: "esp32:esp32:esp32",
      core: "esp32:esp32"
    });

    expect(result.readyToCompile).toBe(false);
    expect(result.items.find((item) => item.id === "package-index")?.state).toBe("blocked");
  });

  it("blocks compile when the FQBN cannot resolve to a core", () => {
    const result = readiness({ fqbn: "uno", core: "" });

    expect(result.readyToCompile).toBe(false);
    expect(result.items.find((item) => item.id === "core")?.state).toBe("blocked");
  });

  it("keeps wiring warnings visible without blocking upload", () => {
    const result = readiness({ wiringDiagnostics: [diagnostic("warning")] });

    expect(result.readyToUpload).toBe(true);
    expect(result.warningCount).toBe(1);
    expect(result.items.find((item) => item.id === "wiring")?.state).toBe("warning");
  });

  it("blocks compile and upload for wiring errors", () => {
    const result = readiness({ wiringDiagnostics: [diagnostic("error")] });

    expect(result.readyToCompile).toBe(false);
    expect(result.readyToUpload).toBe(false);
    expect(result.items.find((item) => item.id === "wiring")?.state).toBe("blocked");
  });

  it("blocks false compile readiness until exact Uno library pins are installed", () => {
    const result = readiness({
      libraryReadiness: {
        status: "version-mismatch",
        ready: false,
        blocksCompile: true,
        requirements: [{ name: "Servo", version: "1.3.0" }],
        installSpecs: ["Servo@1.3.0"],
        detail: "Servo needs 1.3.0; installed: 1.2.2."
      }
    });

    expect(result.readyToCompile).toBe(false);
    expect(result.items.find((item) => item.id === "libraries")).toMatchObject({ state: "blocked" });
    expect(result.detail).toBe("1 setup item left.");
  });

  it("allows the explicit auto-install legacy path without claiming libraries are already installed", () => {
    const result = readiness({
      fqbn: "arduino:avr:nano",
      libraryReadiness: {
        status: "legacy-install",
        ready: false,
        blocksCompile: false,
        requirements: [{ name: "Servo", version: "1.3.0" }],
        installSpecs: ["Servo@1.3.0"],
        detail: "Legacy compile will install Servo@1.3.0 before building."
      }
    });

    expect(result.readyToCompile).toBe(true);
    expect(result.items.find((item) => item.id === "libraries")).toMatchObject({ state: "info" });
  });
});
