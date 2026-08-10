// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PinValue, ProjectDocument } from "@abl/block-schema";
import { components } from "@abl/catalog";
import type { RuntimeBoardInput, RuntimeBoardInputTarget } from "./boardInputs";
import type { CircuitRuntimeSnapshot } from "./circuitRuntime";
import type { CircuitStudioModel } from "./circuitStudio";
import { COMPILER_CONTRACT_VERSION, type FirmwareArtifact } from "./compilerAdapter";
import type { CompiledFirmwareRuntimeDiagnostics } from "./useCompiledFirmwareRuntime";
import type { SimulationRuntimeDiagnostics } from "./useSimulationRuntime";
import CircuitStudioPanel from "./CircuitStudioPanel";

vi.mock("./CircuitLabCanvas", () => ({
  default: () => <div data-testid="circuit-canvas" />
}));

const project: ProjectDocument = {
  schemaVersion: "1.1.0",
  name: "Runtime inputs",
  boardId: "arduino-uno",
  components: [],
  connections: [],
  program: []
};

const model: CircuitStudioModel = {
  boardName: "Arduino Uno",
  projectName: project.name,
  placements: [],
  wires: [],
  steps: [],
  events: [],
  benchTests: [],
  simulatorPlan: {
    tone: "ready",
    title: "Ready",
    detail: "Runtime input controls are available.",
    coveragePercent: 100,
    supportedParts: 0,
    unsupportedParts: [],
    virtualTests: 0,
    items: []
  },
  breadboardPlan: {
    tone: "ready",
    title: "Ready",
    detail: "No wiring issues.",
    powerWires: 0,
    groundWires: 0,
    signalWires: 0,
    busWires: 0,
    simulatorHints: [],
    items: []
  },
  stats: {
    components: 0,
    wires: 0,
    powerWires: 0,
    signalWires: 0,
    warnings: 0,
    errors: 0
  }
};

function snapshot(
  pinValues: Record<string, PinValue>,
  componentState: Record<string, Record<string, PinValue>> = {}
): CircuitRuntimeSnapshot {
  return {
    pinValues,
    componentState,
    serialLog: [],
    running: false,
    stepIndex: 0,
    delayRemainingMs: 0,
    warnings: []
  };
}

function setNativeRangeValue(input: HTMLInputElement, value: number) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("HTMLInputElement value setter is unavailable.");
  setter.call(input, String(value));
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function renderPanel(
  runtimeInputPins: RuntimeBoardInput[],
  initialSnapshot: CircuitRuntimeSnapshot,
  onSetInput = vi.fn<(target: RuntimeBoardInputTarget, value: PinValue) => void>(),
  panelModel = model,
  firmware?: { diagnostics: CompiledFirmwareRuntimeDiagnostics; artifact: FirmwareArtifact }
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  const render = (
    nextSnapshot: CircuitRuntimeSnapshot,
    nextDiagnostics: SimulationRuntimeDiagnostics | CompiledFirmwareRuntimeDiagnostics =
      firmware?.diagnostics ?? {
        status: "paused",
        backend: "behavioral-ir-v1",
        isolation: "worker",
        virtualTimeUs: 0
      }
  ) => {
    act(() => {
      root.render(
        <CircuitStudioPanel
          focus="test"
          model={panelModel}
          project={project}
          definitions={components}
          runtimeSnapshot={nextSnapshot}
          runtimeDiagnostics={nextDiagnostics}
          runtimeInputPins={runtimeInputPins}
          simulationEngine={firmware ? "firmware" : "quick"}
          compiledFirmwareArtifact={firmware?.artifact}
          onSetInput={onSetInput}
        />
      );
    });
  };

  render(initialSnapshot);
  return { container, onSetInput, render, root };
}

function unmount(root: Root) {
  act(() => root.unmount());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("runtime board input controls", () => {
  it("keeps a cold A0 firmware value as an analog 0..1023 slider with a centered default", () => {
    const input: RuntimeBoardInput = {
      pin: "A0",
      componentId: "pot_1",
      componentLabel: "Knob",
      pinName: "signal",
      control: { kind: "analog", min: 0, max: 1023, step: 1, defaultValue: 512 }
    };
    const view = renderPanel([input], snapshot({ A0: "LOW" }));
    const slider = view.container.querySelector<HTMLInputElement>('.board-input-pin input[type="range"]');

    expect(slider).not.toBeNull();
    expect(slider?.min).toBe("0");
    expect(slider?.max).toBe("1023");
    expect(slider?.value).toBe("512");
    expect(view.container.querySelector(".board-input-pin output")?.textContent).toBe("512");

    act(() => setNativeRangeValue(slider!, 700));
    expect(view.onSetInput).toHaveBeenCalledTimes(1);
    expect(view.onSetInput).toHaveBeenCalledWith("A0", 700);
    unmount(view.root);
  });

  it("labels an active-low pull-up button as Released/Pressed and sends the electrical value", () => {
    const input: RuntimeBoardInput = {
      pin: "2",
      componentId: "button_1",
      componentLabel: "Button",
      pinName: "signal",
      control: { kind: "input-pullup", defaultValue: "HIGH", pressedValue: "LOW", releasedValue: "HIGH" }
    };
    const view = renderPanel([input], snapshot({ "2": "HIGH" }));
    const button = view.container.querySelector<HTMLButtonElement>(".board-input-pin button");

    expect(button?.textContent).toContain("Released");
    act(() => button?.click());
    expect(view.onSetInput).toHaveBeenLastCalledWith("2", "LOW");

    view.render(snapshot({ "2": "LOW" }));
    const pressedButton = view.container.querySelector<HTMLButtonElement>(".board-input-pin button");
    expect(pressedButton?.textContent).toContain("Pressed");
    act(() => pressedButton?.click());
    expect(view.onSetInput).toHaveBeenLastCalledWith("2", "HIGH");
    unmount(view.root);
  });

  it("keeps ordinary digital inputs as explicit LOW/HIGH toggles", () => {
    const input: RuntimeBoardInput = {
      pin: "3",
      componentId: "pir_1",
      componentLabel: "Motion",
      pinName: "signal",
      control: { kind: "digital", defaultValue: "LOW", lowValue: "LOW", highValue: "HIGH" }
    };
    const view = renderPanel([input], snapshot({ D3: "LOW" }));
    const button = view.container.querySelector<HTMLButtonElement>(".board-input-pin button");

    expect(button?.textContent).toContain("LOW");
    act(() => button?.click());
    expect(view.onSetInput).toHaveBeenCalledWith("3", "HIGH");
    unmount(view.root);
  });

  it("renders HC-SR04 as one labeled 2..400 cm slider and dispatches component distance", () => {
    const target = { kind: "component", componentId: "distance_1", key: "targetDistanceCm" } as const;
    const input: RuntimeBoardInput = {
      pin: "7",
      componentId: "distance_1",
      componentLabel: "Distance Sensor",
      pinName: "echo",
      target,
      control: { kind: "ultrasonic-distance", min: 2, max: 400, step: 1, defaultValue: 42, unit: "cm" }
    };
    const view = renderPanel([input], snapshot({ D7: "LOW" }, { distance_1: { TARGETDISTANCECM: 42 } }));
    const slider = view.container.querySelector<HTMLInputElement>('.board-input-pin input[type="range"]');

    expect(view.container.querySelectorAll(".board-input-pin")).toHaveLength(1);
    expect(view.container.querySelector(".board-input-pin button")).toBeNull();
    expect(view.container.querySelector(".board-input-pin")?.textContent).toContain("Target distance");
    expect(slider?.getAttribute("aria-label")).toBe("Distance Sensor target distance");
    expect(slider?.min).toBe("2");
    expect(slider?.max).toBe("400");
    expect(slider?.value).toBe("42");
    expect(view.container.querySelector(".board-input-pin output")?.textContent).toBe("42 cm");

    act(() => setNativeRangeValue(slider!, 200));
    expect(view.onSetInput).toHaveBeenCalledWith(target, 200);
    unmount(view.root);
  });

  it("renders labeled DHT temperature and humidity sliders with live component values", () => {
    const temperatureTarget = { kind: "component", componentId: "weather_1", key: "temperatureC" } as const;
    const humidityTarget = { kind: "component", componentId: "weather_1", key: "humidity" } as const;
    const inputs: RuntimeBoardInput[] = [
      {
        pin: "4",
        componentId: "weather_1",
        componentLabel: "Weather Sensor",
        pinName: "temperature",
        target: temperatureTarget,
        control: { kind: "component-range", label: "Temperature", min: -40, max: 80, step: 1, defaultValue: 22, unit: "°C" }
      },
      {
        pin: "4",
        componentId: "weather_1",
        componentLabel: "Weather Sensor",
        pinName: "humidity",
        target: humidityTarget,
        control: { kind: "component-range", label: "Humidity", min: 0, max: 100, step: 1, defaultValue: 45, unit: "% RH" }
      }
    ];
    const view = renderPanel(inputs, snapshot({}, { weather_1: { temperatureC: 18, humidity: 70 } }));
    const sliders = Array.from(view.container.querySelectorAll<HTMLInputElement>('.board-input-pin input[type="range"]'));

    expect(sliders).toHaveLength(2);
    expect(sliders.map((slider) => slider.getAttribute("aria-label"))).toEqual([
      "Weather Sensor temperature",
      "Weather Sensor humidity"
    ]);
    expect(sliders.map((slider) => slider.value)).toEqual(["18", "70"]);
    expect(Array.from(view.container.querySelectorAll(".board-input-pin output"), (output) => output.textContent)).toEqual([
      "18 °C",
      "70 % RH"
    ]);

    act(() => setNativeRangeValue(sliders[0]!, -5));
    act(() => setNativeRangeValue(sliders[1]!, 82));
    expect(view.onSetInput).toHaveBeenCalledWith(temperatureTarget, -5);
    expect(view.onSetInput).toHaveBeenCalledWith(humidityTarget, 82);
    unmount(view.root);
  });

  it("groups joystick axes and its active-low button without duplicate range dispatch", () => {
    const inputs: RuntimeBoardInput[] = [
      {
        pin: "A2",
        componentId: "joystick_1",
        componentLabel: "Joystick",
        pinName: "x",
        control: { kind: "analog", min: 0, max: 1023, step: 1, defaultValue: 512 }
      },
      {
        pin: "A3",
        componentId: "joystick_1",
        componentLabel: "Joystick",
        pinName: "y",
        control: { kind: "analog", min: 0, max: 1023, step: 1, defaultValue: 512 }
      },
      {
        pin: "12",
        componentId: "joystick_1",
        componentLabel: "Joystick",
        pinName: "button",
        control: { kind: "input-pullup", defaultValue: "HIGH", pressedValue: "LOW", releasedValue: "HIGH" }
      }
    ];
    const view = renderPanel(inputs, snapshot({ A2: "LOW", A3: 900, D12: "HIGH" }));
    const card = view.container.querySelector(".joystick-input-card");
    const axes = card?.querySelectorAll<HTMLInputElement>('input[type="range"]');
    const button = card?.querySelector<HTMLButtonElement>("button");

    expect(card).not.toBeNull();
    expect(view.container.querySelectorAll(".board-input-pin")).toHaveLength(0);
    expect(axes?.[0]?.value).toBe("512");
    expect(axes?.[1]?.value).toBe("900");
    expect(button?.textContent).toContain("Released");

    act(() => setNativeRangeValue(axes![0]!, 800));
    expect(view.onSetInput).toHaveBeenCalledTimes(1);
    expect(view.onSetInput).toHaveBeenLastCalledWith("A2", 800);

    act(() => button?.click());
    expect(view.onSetInput).toHaveBeenLastCalledWith("12", "LOW");
    unmount(view.root);
  });

  it("keeps teaching calculations collapsed and labels live runtime output as authoritative", () => {
    const panelModel: CircuitStudioModel = {
      ...model,
      benchTests: [
        {
          id: "button-led",
          title: "Press the button",
          setup: "The button reads LOW while pressed.",
          expected: "The LED follows the running sketch.",
          tone: "input",
          simulation: {
            kind: "button-led",
            controls: [
              { id: "pressed", label: "Button", kind: "toggle", defaultValue: false, offLabel: "Released", onLabel: "Pressed" }
            ],
            metadata: { buttonLabel: "Button", ledLabel: "LED" }
          },
          readings: []
        }
      ]
    };
    const view = renderPanel([], snapshot({ D8: "HIGH" }), vi.fn(), panelModel);
    const prediction = view.container.querySelector<HTMLDetailsElement>(".bench-prediction");

    expect(view.container.querySelector(".bench-runtime-source")?.textContent).toContain("Live runtime is the source of truth");
    expect(prediction?.open).toBe(false);
    expect(prediction?.querySelector("summary")?.textContent).toContain("Optional prediction worksheet");
    expect(prediction?.textContent).toContain("not output captured from the running sketch");
    unmount(view.root);
  });

  it("labels cache-restored firmware and warns that upload rechecks the toolchain", () => {
    const artifact: FirmwareArtifact = {
      contractVersion: COMPILER_CONTRACT_VERSION,
      requestId: "cached-ui",
      format: "intel-hex",
      intelHex: ":020000000C945E\n:00000001FF\n",
      diagnostics: [],
      manifest: {
        sourceHash: "a".repeat(64),
        fqbn: "arduino:avr:uno",
        toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8",
        compiler: "avr-g++",
        compilerVersion: "7.3.0-atmel3.6.1-arduino7",
        core: "arduino:avr",
        coreVersion: "1.8.8",
        libraryVersions: {}
      }
    };
    const view = renderPanel([], snapshot({}), vi.fn(), model, {
      artifact,
      diagnostics: {
        status: "ready",
        backend: "avr8js-uno-v1",
        isolation: "worker",
        virtualTimeUs: 0,
        artifactHash: "b".repeat(64),
        artifactOrigin: "cache"
      }
    });

    expect(view.container.querySelector(".firmware-prepare-card")?.textContent).toContain("Cached firmware restored");
    expect(view.container.querySelector(".firmware-prepare-card")?.textContent).toContain("upload rechecks toolchain");
    expect(view.container.querySelector(".runtime-diagnostics")?.textContent).toContain("Cached exact HEX");
    unmount(view.root);
  });

  it("exposes result sections as headings without changing their visual wrappers", () => {
    const view = renderPanel([], snapshot({}));
    const headings = Array.from(view.container.querySelectorAll<HTMLElement>('[role="heading"]'));

    expect(headings.find((heading) => heading.textContent === "Simulator Readiness")?.getAttribute("aria-level")).toBe("3");
    expect(headings.find((heading) => heading.textContent === "Simulation Controls")?.getAttribute("aria-level")).toBe("3");
    expect(headings.find((heading) => heading.textContent === "Execution Trace")?.getAttribute("aria-level")).toBe("3");
    unmount(view.root);
  });

  it("announces runtime state transitions politely without including virtual time", () => {
    const view = renderPanel([], snapshot({}));
    const status = view.container.querySelector<HTMLElement>('[role="status"][aria-live="polite"]');

    expect(status?.getAttribute("aria-atomic")).toBe("true");
    expect(status?.textContent).toContain("Paused");
    expect(status?.textContent).not.toContain("0 µs");

    view.render(
      { ...snapshot({}), running: true },
      { status: "running", backend: "behavioral-ir-v1", isolation: "worker", virtualTimeUs: 9_000_000 }
    );

    expect(status?.textContent).toContain("Running");
    expect(status?.textContent).not.toContain("9.0 s");
    unmount(view.root);
  });

  it("marks serial output as an append-only polite log", () => {
    const initialLines = Array.from({ length: 24 }, (_, index) => `serial ${index}`);
    const view = renderPanel([], { ...snapshot({}), serialLog: initialLines });
    const log = view.container.querySelector<HTMLElement>('[role="log"]');
    const preservedLine = Array.from(log?.querySelectorAll("span") ?? []).find((line) => line.textContent === "serial 1");

    expect(log?.getAttribute("aria-live")).toBe("polite");
    expect(log?.getAttribute("aria-relevant")).toBe("additions");
    expect(log?.getAttribute("aria-label")).toBe("Execution trace output");

    view.render({ ...snapshot({}), serialLog: [...initialLines, "serial 24"] });
    const updatedLines = Array.from(log?.querySelectorAll("span") ?? []);

    expect(updatedLines).toHaveLength(24);
    expect(updatedLines.at(-1)?.textContent).toBe("serial 24");
    expect(updatedLines.find((line) => line.textContent === "serial 1")).toBe(preservedLine);
    unmount(view.root);
  });
});
