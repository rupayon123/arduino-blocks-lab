import type { CompileRequest } from "../compilerAdapter";
import {
  sha256Text,
  validateFirmwareArtifact
} from "../compilerAdapter";
import type {
  FirmwareSimulationSessionConfig,
  PreparedFirmwareSimulationSessionConfig
} from "./protocol";

export async function prepareFirmwareSimulationSession(
  config: FirmwareSimulationSessionConfig
): Promise<PreparedFirmwareSimulationSessionConfig> {
  if (config.project.boardId !== "arduino-uno") {
    throw new Error("Compiled firmware simulation currently supports Arduino Uno projects only.");
  }
  if (config.artifact.manifest.fqbn !== "arduino:avr:uno") {
    throw new Error("Compiled firmware simulation requires an arduino:avr:uno artifact.");
  }

  const source = config.project.generatedSketch;
  if (typeof source !== "string" || !source.trim()) {
    throw new Error("The current generated sketch is required to verify firmware freshness.");
  }
  const expectedSourceHash = await sha256Text(source);
  if (config.artifact.manifest.sourceHash !== expectedSourceHash) {
    throw new Error("The firmware artifact is stale for the current generated sketch.");
  }

  const request: CompileRequest = {
    contractVersion: config.artifact.contractVersion,
    requestId: config.artifact.requestId,
    source,
    sourceHash: expectedSourceHash,
    fqbn: config.artifact.manifest.fqbn,
    libraries: Object.entries(config.artifact.manifest.libraryVersions).map(([name, version]) => ({ name, version })),
    toolchainProfile: config.artifact.manifest.toolchainProfile
  };
  validateFirmwareArtifact(request, config.artifact);

  return {
    project: config.project,
    artifact: config.artifact,
    expectedSourceHash
  };
}
