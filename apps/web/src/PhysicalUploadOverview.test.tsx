// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import PhysicalUploadOverview from "./PhysicalUploadOverview";
import type { DeviceWorkflow } from "./deviceWorkflow";

afterEach(() => vi.unstubAllGlobals());

it("offers a sketch download and helper recovery while desktop USB detection is unavailable", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const onSetup = vi.fn();
  const onExport = vi.fn();
  try {
    act(() => root.render(<PhysicalUploadOverview desktop board="Arduino Uno"
      workflow={{ nextAction: "check-agent", nextLabel: "Check agent", title: "Local helper",
        detail: "Reopen Arduino Blocks Lab, then check Hardware Setup Status.", progress: 36, steps: [] }}
      canRun={false} onRun={vi.fn()} usbStatus="USB detection requires the local helper." canScan={false}
      onScan={vi.fn()} compilerStatus="Compiler check unavailable." onSetup={onSetup} onExport={onExport}
      awaitingApproval={false} />));
    expect(node.querySelector("progress")).toBeNull();
    expect(node.querySelector(".physical-upload-export h4")?.textContent).toBe("Sketch export");
    const setup = node.querySelector<HTMLButtonElement>(".physical-upload-main button")!;
    const download = node.querySelector<HTMLButtonElement>(".physical-upload-export button")!;
    expect(setup.disabled).toBe(false);
    expect(download.disabled).toBe(false);
    setup.click();
    download.click();
    expect(onSetup).toHaveBeenCalledOnce();
    expect(onExport).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});

it("keeps export available while USB detection is busy and waits for approval before transfer", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const workflow: DeviceWorkflow = {
    nextAction: "detect", nextLabel: "Detect board", title: "USB board", detail: "USB", progress: 45, steps: []
  };
  const props = {
    board: "Arduino Uno", workflow, canRun: true, onRun: vi.fn(), canScan: false, onScan: vi.fn(),
    usbStatus: "Checking", compilerStatus: "Ready", onSetup: vi.fn(), onExport: vi.fn(), onViewCode: vi.fn(), awaitingApproval: false
  };
  act(() => root.render(<PhysicalUploadOverview {...props} />));
  const primary = () => node.querySelector<HTMLButtonElement>(".physical-upload-main button");
  expect(primary()?.disabled).toBe(true);
  primary()?.click();
  node.querySelector<HTMLButtonElement>(".physical-upload-export button")?.click();
  const viewCode = Array.from(node.querySelectorAll<HTMLButtonElement>(".physical-upload-export button"))
    .find(button => button.textContent === "View Arduino C++");
  expect(viewCode?.disabled).toBe(false);
  viewCode?.click();
  expect(props.onScan).not.toHaveBeenCalled();
  expect(props.onExport).toHaveBeenCalledOnce();
  expect(props.onViewCode).toHaveBeenCalledOnce();

  act(() => root.render(<PhysicalUploadOverview {...props} canScan />));
  primary()?.click();
  expect(props.onScan).toHaveBeenCalledOnce();
  expect(props.onRun).not.toHaveBeenCalled();

  act(() => root.render(<PhysicalUploadOverview {...props} nativeUploaderReady={false} workflow={{...workflow, nextAction:"upload"}} />));
  expect(node.textContent).toContain("AVRDUDE needs a setup check.");
  expect(primary()?.textContent).toContain("Hardware setup");
  primary()?.click();
  expect(props.onSetup).toHaveBeenCalledOnce();
  expect(props.onRun).not.toHaveBeenCalled();

  act(() => root.render(<PhysicalUploadOverview {...props} nativeUploaderReady workflow={{...workflow, nextAction:"upload"}} />));
  expect(node.textContent).toContain("AVRDUDE startup verified.");
  expect(primary()?.disabled).toBe(false);

  act(() => root.render(<PhysicalUploadOverview {...props} awaitingApproval workflow={{...workflow, nextAction:"upload"}} />));
  expect(primary()).toBeNull();
  act(() => root.unmount());
});

it("retains keyboard focus and ignores another activation while a USB check runs", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const onScan = vi.fn();
  const props = {
    board: "Arduino Uno",
    workflow: { nextAction: "detect", nextLabel: "Detect board", title: "USB board", detail: "USB", progress: 45, steps: [] } as DeviceWorkflow,
    canRun: true, onRun: vi.fn(), canScan: true, onScan, usbStatus: "No board found",
    compilerStatus: "Ready", onSetup: vi.fn(), onExport: vi.fn(), awaitingApproval: false
  };
  try {
    act(() => root.render(<PhysicalUploadOverview {...props} />));
    const scan = node.querySelector<HTMLButtonElement>(".physical-upload-main button")!;
    scan.focus();
    scan.click();
    act(() => root.render(<PhysicalUploadOverview {...props} scanning usbStatus="Checking available USB boards…" />));
    expect(scan.disabled).toBe(false);
    expect(scan.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(scan);
    scan.click();
    expect(onScan).toHaveBeenCalledOnce();
    act(() => root.render(<PhysicalUploadOverview {...props} />));
    expect(document.activeElement).toBe(scan);
    scan.click();
    expect(onScan).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    node.remove();
  }
});
