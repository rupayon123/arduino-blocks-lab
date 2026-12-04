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
      case "run-to-edge":
        return { type: "snapshot", snapshot: runtime.runToEdge(command.condition) };
      case "run-to-adc":
        return { type: "snapshot", snapshot: runtime.runToAdc(command.condition) };
      case "run-to-serial":
        return { type: "snapshot", snapshot: runtime.runToSerial(command.text) };
      case "queue-serial-text":
        return { type: "snapshot", snapshot: runtime.queueSerialText(command.text) };
      case "pause":
        return { type: "snapshot", snapshot: runtime.pause() };
      case "advance":
        return { type: "snapshot", snapshot: runtime.advanceMicroseconds(command.durationUs) };
      case "reset":
        return { type: "snapshot", snapshot: runtime.reset() };
      case "schedule-button-pulse":
        return { type: "snapshot", snapshot: runtime.scheduleButtonPulse(command.pin, command.durationMs) };
      case "set-divider-resistance":
        return { type: "snapshot", snapshot: runtime.setDividerResistance(command.adjustment) };
      case "schedule-analog-step":
        return { type: "snapshot", snapshot: runtime.scheduleAnalogStep(command.pin, command.value, command.delayMs) };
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
      case "set-ultrasonic-echo":
        return {
          type: "snapshot",
          snapshot: runtime.setUltrasonicEcho(command.componentId, command.enabled)
        };
      case "set-ultrasonic-skip-next-echo":
        return {
          type: "snapshot",
          snapshot: runtime.setUltrasonicSkipNextEcho(command.componentId, command.queued)
        };
      case "set-dht-reading":
        return {
          type: "snapshot",
          snapshot: runtime.setDhtReading(command.componentId, {
            ...(command.humidity === undefined ? {} : { humidity: command.humidity }),
            ...(command.temperatureC === undefined ? {} : { temperatureC: command.temperatureC })
          })
        };
      case "set-dht-checksum-fault":
        return { type: "snapshot", snapshot: runtime.setDhtChecksumFault(command.componentId, command.queued) };
      case "restart-with-lcd-address":
        return { type: "snapshot", snapshot: runtime.restartWithLcdAddress(command.componentId, command.address) };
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
