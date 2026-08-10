// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { ProjectDocument } from "@abl/block-schema";
import { components as definitions, starterProjects } from "@abl/catalog";
import { afterEach, describe, expect, it, vi } from "vitest";
import { boardInputsFromConnections, resolveRuntimeBoardInputValues } from "./boardInputs";
import type { AppLifecycleGateway } from "./platform/contracts";
import { useSimulationRuntime } from "./useSimulationRuntime";

const lifecycle: AppLifecycleGateway = {
  currentState: () => "active",
  onChange: () => () => undefined
};

describe("quick-preview input defaults", () => {
  it("keeps Button LED released and Servo Knob centered after initialization and reset", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    const buttonSession = await renderStarter(starterProjects.buttonLed);
    expect(buttonSession.current()?.runtimeSnapshot.pinValues["2"]).toBe("HIGH");
    await act(async () => {
      buttonSession.current()?.reset();
      await vi.waitFor(() => expect(buttonSession.current()?.runtimeSnapshot.pinValues["2"]).toBe("HIGH"));
    });
    await act(async () => buttonSession.root.unmount());

    const servoSession = await renderStarter(starterProjects.servoKnob);
    expect(servoSession.current()?.runtimeSnapshot.pinValues.A0).toBe(512);
    await act(async () => {
      servoSession.current()?.reset();
      await vi.waitFor(() => expect(servoSession.current()?.runtimeSnapshot.pinValues.A0).toBe(512));
    });
    await act(async () => servoSession.root.unmount());
  });

  it("initializes HC-SR04 at 42 cm, applies slider changes, and resets to the default", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const session = await renderStarter(starterProjects.ultrasonicDistance);
    const sensorId = starterProjects.ultrasonicDistance.components[0]!.id;
    const target = { kind: "component", componentId: sensorId, key: "targetDistanceCm" } as const;

    expect(session.current()?.runtimeSnapshot.componentState[sensorId]?.TARGETDISTANCECM).toBe(42);
    await act(async () => {
      session.current()?.setInput(target, 200);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(session.current()?.runtimeSnapshot.componentState[sensorId]?.TARGETDISTANCECM).toBe(200)
      );
    });
    await act(async () => {
      session.current()?.step();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(session.current()?.runtimeSnapshot.serialLog).toContain("distance_cm: 200")
      );
    });
    await act(async () => {
      session.current()?.reset();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(session.current()?.runtimeSnapshot.componentState[sensorId]?.TARGETDISTANCECM).toBe(42)
      );
    });
    await act(async () => session.root.unmount());
  });

  it("applies live DHT weather changes to Quick Preview and restores room defaults", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const session = await renderStarter(starterProjects.dhtDisplay);
    const sensorId = starterProjects.dhtDisplay.components.find((component) => component.componentId === "dht22")!.id;
    const temperature = { kind: "component", componentId: sensorId, key: "temperatureC" } as const;
    const humidity = { kind: "component", componentId: sensorId, key: "humidity" } as const;

    await act(async () => {
      await vi.waitFor(() => expect(session.current()?.diagnostics.status).toBe("ready"));
      expect(session.current()?.runtimeSnapshot.componentState[sensorId]).toMatchObject({ TEMPERATUREC: 22, HUMIDITY: 45 });
    });
    await act(async () => {
      session.current()?.setInput(temperature, 31);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(session.current()?.runtimeSnapshot.componentState[sensorId]).toMatchObject({ TEMPERATUREC: 31, HUMIDITY: 45 })
      );
    });
    await act(async () => {
      session.current()?.setInput(humidity, 76);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(session.current()?.runtimeSnapshot.componentState[sensorId]).toMatchObject({ TEMPERATUREC: 31, HUMIDITY: 76 })
      );
    });
    await act(async () => {
      session.current()?.step();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(session.current()?.runtimeSnapshot.serialLog).toContain(`${sensorId}_temp: 31`);
        expect(session.current()?.runtimeSnapshot.serialLog).toContain(`${sensorId}_humidity: 76%`);
      });
    });
    await act(async () => {
      session.current()?.reset();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(session.current()?.runtimeSnapshot.componentState[sensorId]).toMatchObject({ TEMPERATUREC: 22, HUMIDITY: 45 })
      );
    });
    await act(async () => session.root.unmount());
  });
});

async function renderStarter(project: ProjectDocument) {
  let runtime: ReturnType<typeof useSimulationRuntime> | undefined;
  const inputs = resolveRuntimeBoardInputValues(
    boardInputsFromConnections(project, project.components, definitions),
    project.simulationState?.pinValues
  );
  const config = {
    project,
    definitions,
    initialState: project.simulationState
  };

  function Harness() {
    const value = useSimulationRuntime({
      config,
      runtimeKey: project.name,
      initialInputs: inputs,
      active: true,
      speed: 1,
      lifecycle,
      onPersistSnapshot: vi.fn()
    });
    useEffect(() => {
      runtime = value;
    }, [value]);
    return null;
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(Harness)));
  await act(async () => {
    await vi.waitFor(() => expect(runtime?.diagnostics.status).toBe("ready"));
  });
  return { root, current: () => runtime };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
