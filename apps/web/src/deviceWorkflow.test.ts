import { describe, expect, it } from "vitest";
import { collectDeviceWorkflow, type DeviceWorkflowInput } from "./deviceWorkflow";
import { isDesktopAppUrl } from "./desktopArduinoSetup";

const manualSetupInstruction = /npm|node\.?js|terminal|arduino_cli_path|install arduino cli|(?:start|run) (?:the )?(?:local |desktop )?agent/i;

const baseInput: DeviceWorkflowInput = {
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
  libraryReadiness: {
    status: "not-required",
    ready: true,
    blocksCompile: false,
    requirements: [],
    installSpecs: [],
    detail: "No external libraries needed."
  },
  uploadReadiness: {
    title: "Ready to upload",
    detail: "Everything needed for a real board upload is in place.",
    readyToCompile: true,
    readyToUpload: true,
    blockedCount: 0,
    warningCount: 0,
    items: []
  },
  compileState: "idle",
  firmwareProofRequired: false,
  firmwareProven: false,
  uploadState: "idle",
  serialOpen: false,
  wiringDiagnostics: []
};

describe("collectDeviceWorkflow", () => {
  it("uses in-app recovery for packaged desktop and keeps hosted-web agent guidance", () => {
    const desktopExperience = isDesktopAppUrl("abl://app/#workspace") ? "desktop" : "web";
    const desktop = collectDeviceWorkflow({
      ...baseInput,
      experience: desktopExperience,
      agentOnline: false,
      cliStatus: null,
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: false, readyToUpload: false }
    });
    const web = collectDeviceWorkflow({
      ...baseInput,
      experience: "web",
      agentOnline: false,
      cliStatus: null,
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: false, readyToUpload: false }
    });
    const desktopToolFailure = collectDeviceWorkflow({
      ...baseInput,
      experience: desktopExperience,
      cliStatus: {
        available: false,
        cli: "arduino-cli",
        error: "Install Arduino CLI or set ARDUINO_CLI_PATH, then restart the agent."
      },
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: false, readyToUpload: false }
    });

    const desktopAgentDetail = desktop.steps.find((step) => step.id === "agent")?.detail ?? "";
    const desktopToolDetail = desktopToolFailure.steps.find((step) => step.id === "agent")?.detail ?? "";
    expect(`${desktopAgentDetail}\n${desktopToolDetail}`).not.toMatch(manualSetupInstruction);
    expect(desktopAgentDetail).toContain("Arduino Blocks Lab");
    expect(desktopToolDetail).toContain("Hardware Setup Status");
    expect(web.steps.find((step) => step.id === "agent")?.detail).toBe("Start the local agent, then check again.");
  });

  it("starts with checking the agent when the local helper is offline", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      agentOnline: false,
      cliStatus: null,
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: false, readyToUpload: false }
    });

    expect(workflow.title).toBe("Next: Agent + CLI");
    expect(workflow.nextAction).toBe("check-agent");
    expect(workflow.steps.find((step) => step.id === "agent")?.state).toBe("blocked");
  });

  it("asks for USB detection when compile is ready but no port is selected", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      selectedPort: "",
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: true, readyToUpload: false }
    });

    expect(workflow.nextAction).toBe("detect");
    expect(workflow.steps.find((step) => step.id === "compile")?.state).toBe("current");
    expect(workflow.steps.find((step) => step.id === "upload")?.state).toBe("waiting");
  });

  it("prompts teachers to prepare a valid board core before libraries and compile", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      coreReady: false
    });

    expect(workflow.nextAction).toBe("install-core");
    expect(workflow.steps.find((step) => step.id === "core")?.state).toBe("current");
  });

  it("adds a third-party package index before preparing a matching core", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      packageIndexNeeded: true,
      packageIndexReady: false,
      packageIndexLabel: "ESP32",
      fqbn: "esp32:esp32:esp32",
      core: "esp32:esp32",
      coreReady: false,
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: false, readyToUpload: false }
    });

    expect(workflow.nextAction).toBe("add-package-index");
    expect(workflow.steps.find((step) => step.id === "package-index")?.state).toBe("current");
  });

  it("sends incomplete board targets back to target search", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      fqbn: "uno",
      core: "",
      coreReady: false,
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: false, readyToUpload: false }
    });

    expect(workflow.nextAction).toBe("search-target");
    expect(workflow.steps.find((step) => step.id === "core")?.state).toBe("blocked");
  });

  it("moves to upload after a successful compile", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      compileState: "success"
    });

    expect(workflow.nextAction).toBe("upload");
    expect(workflow.steps.find((step) => step.id === "compile")?.state).toBe("done");
    expect(workflow.steps.find((step) => step.id === "upload")?.state).toBe("current");
  });

  it("requires one compiled simulator run before an exact Uno upload", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      compileState: "success",
      firmwareProofRequired: true,
      firmwareProven: false
    });

    expect(workflow.nextAction).toBe("prove-firmware");
    expect(workflow.nextLabel).toBe("Simulate & prove");
    expect(workflow.steps.find((step) => step.id === "simulate-proof")).toMatchObject({
      state: "current",
      action: "prove-firmware"
    });
    expect(workflow.steps.find((step) => step.id === "upload")?.state).toBe("waiting");
  });

  it("moves from compiled proof to exact firmware upload", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      compileState: "success",
      firmwareProofRequired: true,
      firmwareProven: true
    });

    expect(workflow.nextAction).toBe("upload");
    expect(workflow.steps.find((step) => step.id === "simulate-proof")?.state).toBe("done");
  });

  it("keeps wiring warnings visible without taking over the next upload action", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      compileState: "success",
      wiringDiagnostics: [{ severity: "warning", title: "Pin warning", message: "Review this pin." }]
    });

    expect(workflow.nextAction).toBe("upload");
    expect(workflow.steps.find((step) => step.id === "wiring")?.state).toBe("warning");
  });

  it("moves to the monitor after upload succeeds", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      compileState: "success",
      uploadState: "success"
    });

    expect(workflow.nextAction).toBe("monitor");
    expect(workflow.steps.find((step) => step.id === "upload")?.state).toBe("done");
    expect(workflow.steps.find((step) => step.id === "monitor")?.state).toBe("current");
  });

  it("makes exact library installation the next action on an Uno version mismatch", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      libraryReadiness: {
        status: "version-mismatch",
        ready: false,
        blocksCompile: true,
        requirements: [{ name: "Servo", version: "1.3.0" }],
        installSpecs: ["Servo@1.3.0"],
        detail: "Servo needs 1.3.0; installed: 1.2.2."
      },
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: false, readyToUpload: false }
    });

    expect(workflow.nextAction).toBe("install-libraries");
    expect(workflow.steps.find((step) => step.id === "libraries")).toMatchObject({ state: "current" });
  });

  it("does not let stale compile success hide an exact Uno library mismatch", () => {
    const workflow = collectDeviceWorkflow({
      ...baseInput,
      compileState: "success",
      firmwareProofRequired: true,
      firmwareProven: true,
      libraryReadiness: {
        status: "version-mismatch",
        ready: false,
        blocksCompile: true,
        requirements: [{ name: "Servo", version: "1.3.0" }],
        installSpecs: ["Servo@1.3.0"],
        detail: "Servo needs 1.3.0; installed: 1.2.2."
      },
      uploadReadiness: { ...baseInput.uploadReadiness, readyToCompile: false, readyToUpload: false }
    });

    expect(workflow.nextAction).toBe("install-libraries");
    expect(workflow.steps.find((step) => step.id === "libraries")).toMatchObject({
      state: "current",
      detail: "Servo needs 1.3.0; installed: 1.2.2."
    });
    expect(workflow.steps.find((step) => step.id === "upload")?.state).toBe("waiting");
  });
});
