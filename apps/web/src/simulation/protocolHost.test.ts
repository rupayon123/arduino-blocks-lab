import { describe, expect, it } from "vitest";
import { catalog, starterProjects } from "@abl/catalog";
import {
  SIMULATION_PROTOCOL_VERSION,
  type SimulationCommand,
  type SimulationRequest,
  type SimulationResponse
} from "./protocol";
import { SimulationProtocolHost } from "./protocolHost";
import { installSimulationWorker, type SimulationWorkerScope } from "./workerHost";

function commandRequest(requestId: number, command: SimulationCommand): SimulationRequest {
  return {
    protocolVersion: SIMULATION_PROTOCOL_VERSION,
    kind: "request",
    requestId,
    command
  };
}

function initializeRequest(requestId = 1): SimulationRequest {
  return commandRequest(requestId, {
    type: "initialize",
    config: {
      project: {
        components: starterProjects.blink.components,
        program: starterProjects.blink.program,
        connections: starterProjects.blink.connections,
        pinAssignments: starterProjects.blink.pinAssignments
      },
      definitions: catalog.components,
      seed: 7
    }
  });
}

describe("simulation worker protocol host", () => {
  it("requires initialization and preserves request ids in ordered responses", () => {
    const host = new SimulationProtocolHost("worker");
    const beforeInitialization = host.handle(commandRequest(10, { type: "get-snapshot" }));

    expect(beforeInitialization).toMatchObject({ requestId: 10, ok: false });
    if (beforeInitialization.ok) throw new Error("Expected protocol error.");
    expect(beforeInitialization.error.message).toContain("not initialized");

    const initialized = host.handle(initializeRequest(11));
    const ran = host.handle(commandRequest(12, { type: "run", realDeltaUs: 1_000 }));
    const paused = host.handle(commandRequest(13, { type: "pause" }));

    expect([initialized.requestId, ran.requestId, paused.requestId]).toEqual([11, 12, 13]);
    expect(initialized.ok).toBe(true);
    expect(ran).toMatchObject({ ok: true, result: { type: "snapshot" } });
    expect(paused).toMatchObject({ ok: true, result: { type: "snapshot" } });
  });

  it("serializes command failures instead of throwing across the protocol", () => {
    const host = new SimulationProtocolHost("main-thread");
    host.handle(initializeRequest());

    const response = host.handle(commandRequest(2, { type: "set-speed", speed: 0 }));

    expect(response.ok).toBe(false);
    if (response.ok) throw new Error("Expected protocol error.");
    expect(response.error).toMatchObject({ name: "RangeError" });
    expect(response.error.message).toContain("speed");
  });

  it("installs the same protocol on a dedicated worker message boundary", () => {
    let messageListener: ((event: MessageEvent<SimulationRequest>) => void) | undefined;
    const responses: SimulationResponse[] = [];
    const scope: SimulationWorkerScope = {
      addEventListener: (_type, listener) => {
        messageListener = listener;
      },
      postMessage: (message) => responses.push(message)
    };
    const cleanup = installSimulationWorker(scope);

    messageListener?.({ data: initializeRequest(21) } as MessageEvent<SimulationRequest>);
    messageListener?.({ data: commandRequest(22, { type: "get-capabilities" }) } as MessageEvent<SimulationRequest>);

    expect(responses).toHaveLength(2);
    expect(responses[0]).toMatchObject({ requestId: 21, ok: true });
    expect(responses[1]).toMatchObject({
      requestId: 22,
      ok: true,
      result: { type: "capabilities", capabilities: { isolation: "worker" } }
    });
    cleanup();
  });
});
