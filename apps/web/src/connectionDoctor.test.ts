import { describe, expect, it } from "vitest";
import { collectConnectionDoctor, type ConnectionDoctorInput } from "./connectionDoctor";
import { isDesktopAppUrl } from "./desktopArduinoSetup";

const manualSetupInstruction = /npm|node\.?js|terminal|arduino_cli_path|install arduino cli|(?:start|run) (?:the )?(?:local |desktop )?agent/i;

const readyChecklist: ConnectionDoctorInput["uploadReadiness"] = {
  title: "Ready to upload",
  detail: "Everything needed for a real board upload is in place.",
  readyToCompile: true,
  readyToUpload: true,
  blockedCount: 0,
  warningCount: 0,
  items: []
};

const baseInput: ConnectionDoctorInput = {
  agentOnline: true,
  cliStatus: { available: true, cli: "arduino-cli" },
  packageIndexNeeded: false,
  packageIndexReady: true,
  packageIndexState: "idle",
  packageIndexLabel: "Arduino",
  fqbn: "arduino:avr:uno",
  core: "arduino:avr",
  coreReady: true,
  coreState: "idle",
  selectedPort: "/dev/cu.usbmodem101",
  libraries: [],
  librariesReady: true,
  uploadReadiness: readyChecklist,
  compileState: "idle",
  uploadState: "idle",
  serialOpen: false,
  wiringDiagnostics: [],
  recentMessages: ["Agent connected. Arduino CLI ready at arduino-cli."]
};

describe("collectConnectionDoctor", () => {
  it("keeps packaged desktop recovery inside the app while preserving hosted-web setup guidance", () => {
    const desktopExperience = isDesktopAppUrl("abl://app/?agentPort=48123") ? "desktop" : "web";
    const desktopOffline = collectConnectionDoctor({
      ...baseInput,
      experience: desktopExperience,
      agentOnline: false,
      cliStatus: null,
      uploadReadiness: { ...readyChecklist, readyToCompile: false, readyToUpload: false }
    });
    const desktopToolFailure = collectConnectionDoctor({
      ...baseInput,
      experience: desktopExperience,
      cliStatus: { available: false, cli: "arduino-cli", error: "tool unavailable" }
    });
    const desktopCopy = [
      desktopOffline.title,
      desktopOffline.summary,
      desktopOffline.fix,
      desktopOffline.actionLabel,
      desktopToolFailure.title,
      desktopToolFailure.summary,
      desktopToolFailure.fix,
      desktopToolFailure.actionLabel
    ].join("\n");

    expect(desktopCopy).not.toMatch(manualSetupInstruction);
    expect(desktopOffline.fix).toContain("Arduino Blocks Lab");
    expect(desktopToolFailure.fix).toContain("Hardware Setup Status");

    const webOffline = collectConnectionDoctor({
      ...baseInput,
      experience: "web",
      agentOnline: false,
      cliStatus: null,
      uploadReadiness: { ...readyChecklist, readyToCompile: false, readyToUpload: false }
    });
    const webToolFailure = collectConnectionDoctor({
      ...baseInput,
      experience: "web",
      cliStatus: { available: false, cli: "arduino-cli", error: "tool unavailable" }
    });

    expect(webOffline.summary).toBe("The browser app is fine, but real USB upload needs the local agent running on this computer.");
    expect(webOffline.fix).toBe("Open the setup guide, start the agent, then come back and check again.");
    expect(webToolFailure.fix).toBe("Install Arduino CLI or set ARDUINO_CLI_PATH, then restart the agent.");
  });

  it("opens setup guidance when the local agent is offline", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      agentOnline: false,
      cliStatus: null,
      uploadReadiness: { ...readyChecklist, readyToCompile: false, readyToUpload: false }
    });

    expect(result.severity).toBe("blocked");
    expect(result.action).toBe("open-setup");
    expect(result.title).toContain("helper");
  });

  it("points missing header compile errors to library installation", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      libraries: ["DHT sensor library"],
      librariesReady: false,
      compileState: "error",
      recentMessages: ["Compile failed: fatal error: DHT.h: No such file or directory"]
    });

    expect(result.action).toBe("install-libraries");
    expect(result.fix).toContain("DHT sensor library");
  });

  it("prompts for core preparation before first compile on a fresh machine", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      coreReady: false
    });

    expect(result.action).toBe("install-core");
    expect(result.title).toBe("Prepare board support");
  });

  it("asks for the package index before a third-party core install", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      packageIndexNeeded: true,
      packageIndexReady: false,
      packageIndexLabel: "ESP32",
      packageIndexUrl: "https://espressif.github.io/arduino-esp32/package_esp32_index.json",
      fqbn: "esp32:esp32:esp32",
      core: "esp32:esp32",
      coreReady: false
    });

    expect(result.action).toBe("add-package-index");
    expect(result.title).toContain("package index");
  });

  it("offers core preparation when Arduino CLI reports a missing platform", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      coreReady: false,
      compileState: "error",
      recentMessages: ["Compile failed: platform arduino:avr is not installed"]
    });

    expect(result.action).toBe("install-core");
    expect(result.fix).toContain("arduino:avr");
  });

  it("blocks incomplete FQBNs before Arduino CLI sees them", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      fqbn: "uno",
      core: "",
      coreReady: false
    });

    expect(result.action).toBe("search-target");
    expect(result.title).toContain("full target");
  });

  it("diagnoses blocked serial ports during upload", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      compileState: "success",
      uploadState: "error",
      recentMessages: ["Upload failed: avrdude: ser_open(): can't open device /dev/cu.usbmodem101: Resource busy"]
    });

    expect(result.title).toBe("USB port is blocked");
    expect(result.action).toBe("open-setup");
  });

  it("diagnoses avrdude sync failures as target or port mismatch", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      compileState: "success",
      uploadState: "error",
      recentMessages: ["Upload failed: avrdude: stk500_getsync() attempt 1 of 10: not in sync"]
    });

    expect(result.title).toBe("Board did not answer upload");
    expect(result.action).toBe("detect");
  });

  it("moves from successful compile to upload", () => {
    const result = collectConnectionDoctor({
      ...baseInput,
      compileState: "success"
    });

    expect(result.severity).toBe("ready");
    expect(result.action).toBe("upload");
  });
});
