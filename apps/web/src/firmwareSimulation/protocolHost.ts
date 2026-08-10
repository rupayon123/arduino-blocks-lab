import { CompiledUnoFirmwareRuntime } from "./runtime";
import {
  FIRMWARE_SIMULATION_PROTOCOL_VERSION,
  type FirmwareSimulationIsolation,
  type FirmwareSimulationRequest,
  type FirmwareSimulationResponse,
  type FirmwareSimulationResult
} from "./protocol";

export class FirmwareSimulationProtocolHost {
  private runtime?: CompiledUnoFirmwareRuntime;
  private disposed = false;

  constructor(private readonly isolation: FirmwareSimulationIsolation) {}

  handle(request: FirmwareSimulationRequest): FirmwareSimulationResponse {
    try {
      this.assertRequest(request);
      return this.success(request.requestId, this.execute(request));
    } catch (error) {
      return {
        protocolVersion: FIRMWARE_SIMULATION_PROTOCOL_VERSION,
        kind: "response",
        requestId: request.requestId,
        ok: false,
        error: {
          name: error instanceof Error ? error.name : "Error",
          message: error instanceof Error ? error.message : String(error),
          ...(error && typeof error === "object" && "code" in error && typeof error.code === "string"
            ? { code: error.code }
            : {})
        }
      };
    }
  }

  dispose(): void {
    this.runtime = undefined;
    this.disposed = true;
  }

  private execute(request: FirmwareSimulationRequest): FirmwareSimulationResult {
    const command = request.command;
    if (command.type === "initialize") {
      this.runtime = new CompiledUnoFirmwareRuntime(command.config, this.isolation);
      return { type: "snapshot", snapshot: this.runtime.snapshot() };
    }
    if (command.type === "dispose") {
      this.dispose();
      return { type: "disposed" };
    }

    const runtime = this.requireRuntime();
    switch (command.type) {
      case "run":
        return { type: "snapshot", snapshot: runtime.run() };
      case "pause":
        return { type: "snapshot", snapshot: runtime.pause() };
      case "advance":
        return { type: "snapshot", snapshot: runtime.advanceMicroseconds(command.durationUs) };
      case "reset":
        return { type: "snapshot", snapshot: runtime.reset() };
      case "schedule-digital-input":
        return {
          type: "snapshot",
          snapshot: runtime.scheduleDigitalInput(command.atUs, command.pin, command.value)
        };
      case "schedule-analog-input":
        return {
          type: "snapshot",
          snapshot: runtime.scheduleAnalogInput(command.atUs, command.pin, command.value)
        };
      case "set-ultrasonic-distance":
        return {
          type: "snapshot",
          snapshot: runtime.setUltrasonicDistance(command.componentId, command.distanceCm)
        };
      case "set-dht-reading":
        return {
          type: "snapshot",
          snapshot: runtime.setDhtReading(command.componentId, {
            ...(command.humidity === undefined ? {} : { humidity: command.humidity }),
            ...(command.temperatureC === undefined ? {} : { temperatureC: command.temperatureC })
          })
        };
      case "get-snapshot":
        return { type: "snapshot", snapshot: runtime.snapshot() };
      case "get-capabilities":
        return { type: "capabilities", capabilities: runtime.getCapabilities() };
    }
  }

  private requireRuntime(): CompiledUnoFirmwareRuntime {
    if (!this.runtime) throw new Error("Firmware simulation has not been initialized.");
    return this.runtime;
  }

  private assertRequest(request: FirmwareSimulationRequest): void {
    if (this.disposed) throw new Error("Firmware simulation host has been disposed.");
    if (request.protocolVersion !== FIRMWARE_SIMULATION_PROTOCOL_VERSION || request.kind !== "request") {
      throw new Error("Unsupported firmware simulation protocol request.");
    }
  }

  private success(requestId: number, result: FirmwareSimulationResult): FirmwareSimulationResponse {
    return {
      protocolVersion: FIRMWARE_SIMULATION_PROTOCOL_VERSION,
      kind: "response",
      requestId,
      ok: true,
      result
    };
  }
}
