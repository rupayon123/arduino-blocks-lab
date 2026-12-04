import { DeterministicSimulationRuntime } from "./deterministicRuntime";
import {
  SIMULATION_PROTOCOL_VERSION,
  type SimulationIsolation,
  type SimulationRequest,
  type SimulationResponse,
  type SimulationResult
} from "./protocol";

function response(requestId: number, result: SimulationResult): SimulationResponse {
  return {
    protocolVersion: SIMULATION_PROTOCOL_VERSION,
    kind: "response",
    requestId,
    ok: true,
    result
  };
}

function errorResponse(requestId: number, error: unknown): SimulationResponse {
  return {
    protocolVersion: SIMULATION_PROTOCOL_VERSION,
    kind: "response",
    requestId,
    ok: false,
    error: {
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error)
    }
  };
}

export class SimulationProtocolHost {
  private runtime: DeterministicSimulationRuntime | null = null;

  constructor(private readonly isolation: SimulationIsolation) {}

  handle(request: SimulationRequest): SimulationResponse {
    if (request.protocolVersion !== SIMULATION_PROTOCOL_VERSION) {
      return errorResponse(
        request.requestId,
        new Error(
          `Unsupported simulation protocol version ${String(request.protocolVersion)}; expected ${SIMULATION_PROTOCOL_VERSION}.`
        )
      );
    }

    try {
      const { command } = request;
      if (command.type === "initialize") {
        this.runtime?.dispose();
        this.runtime = new DeterministicSimulationRuntime(command.config, this.isolation);
        return response(request.requestId, { type: "snapshot", snapshot: this.runtime.getSnapshot() });
      }

      const runtime = this.requireRuntime();
      switch (command.type) {
        case "run":
          return response(request.requestId, {
            type: "snapshot",
            snapshot: runtime.run(command.realDeltaUs, command.maxOperations)
          });
        case "advance":
          return response(request.requestId, {
            type: "snapshot",
            snapshot: runtime.advance(command.realDeltaUs, command.maxOperations)
          });
        case "pause":
          return response(request.requestId, { type: "snapshot", snapshot: runtime.pause() });
        case "step":
          return response(request.requestId, { type: "snapshot", snapshot: runtime.step() });
        case "finish-wait":
          return response(request.requestId, { type: "snapshot", snapshot: runtime.finishWait() });
        case "reset":
          return response(request.requestId, { type: "snapshot", snapshot: runtime.reset(command.state) });
        case "set-speed":
          return response(request.requestId, { type: "snapshot", snapshot: runtime.setSpeed(command.speed) });
        case "set-divider":
          return response(request.requestId, { type: "snapshot", snapshot: runtime.setDividerResistance(command.adjustment) });
        case "schedule-input": {
          const input = runtime.scheduleInput(command.atUs, command.target, command.value);
          return response(request.requestId, {
            type: "scheduled-input",
            input,
            snapshot: runtime.getSnapshot()
          });
        }
        case "cancel-input": {
          const cancelled = runtime.cancelInput(command.inputId);
          return response(request.requestId, {
            type: "cancelled-input",
            cancelled,
            snapshot: runtime.getSnapshot()
          });
        }
        case "get-snapshot":
          return response(request.requestId, { type: "snapshot", snapshot: runtime.getSnapshot() });
        case "get-capabilities":
          return response(request.requestId, { type: "capabilities", capabilities: runtime.getCapabilities() });
        case "get-trace":
          return response(request.requestId, { type: "trace", trace: runtime.getTrace() });
        case "dispose": {
          const snapshot = runtime.dispose();
          this.runtime = null;
          return response(request.requestId, { type: "disposed", snapshot });
        }
        default:
          return errorResponse(request.requestId, new Error("Unsupported simulation command."));
      }
    } catch (error) {
      return errorResponse(request.requestId, error);
    }
  }

  dispose(): void {
    this.runtime?.dispose();
    this.runtime = null;
  }

  private requireRuntime(): DeterministicSimulationRuntime {
    if (!this.runtime) {
      throw new Error("Simulation runtime is not initialized.");
    }
    return this.runtime;
  }
}
