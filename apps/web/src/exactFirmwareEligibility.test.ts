import { describe, expect, it } from "vitest";
import type { FirmwareArtifact } from "./compilerAdapter";
import type { CompiledFirmwareExecutionProof, CompiledFirmwareRuntimeStatus } from "./useCompiledFirmwareRuntime";
import { isExactFirmwareExecutionProven } from "./exactFirmwareEligibility";

const artifact = {
  requestId: "artifact-current",
  manifest: {
    sourceHash: "source-current",
    fqbn: "arduino:avr:uno"
  }
} as FirmwareArtifact;

const proof: CompiledFirmwareExecutionProof = {
  artifactHash: "hex-current",
  artifactRequestId: "artifact-current",
  sourceHash: "source-current",
  fqbn: "arduino:avr:uno",
  runtimeKey: "runtime-current",
  virtualTimeUs: 1_000
};

function eligibility(overrides: Partial<{
  artifact: FirmwareArtifact | null;
  artifactHash: string;
  sourceHash: string;
  fqbn: string;
  runtimeKey: string;
  runtimeStatus: CompiledFirmwareRuntimeStatus;
  executionProof: CompiledFirmwareExecutionProof | null;
}> = {}) {
  return isExactFirmwareExecutionProven({
    artifact,
    artifactHash: "hex-current",
    sourceHash: "source-current",
    fqbn: "arduino:avr:uno",
    runtimeKey: "runtime-current",
    runtimeStatus: "paused",
    executionProof: proof,
    ...overrides
  });
}

describe("exact firmware execution eligibility", () => {
  it("accepts only proof bound to the current artifact, source, target, hash, and runtime", () => {
    expect(eligibility()).toBe(true);
    expect(eligibility({ artifactHash: "hex-substituted" })).toBe(false);
    expect(eligibility({ sourceHash: "source-stale" })).toBe(false);
    expect(eligibility({ fqbn: "arduino:avr:nano" })).toBe(false);
    expect(eligibility({ runtimeKey: "runtime-stale" })).toBe(false);
    expect(eligibility({ artifact: { ...artifact, requestId: "artifact-substituted" } })).toBe(false);
  });

  it("rejects absent, zero-time, and error-state execution evidence", () => {
    expect(eligibility({ executionProof: null })).toBe(false);
    expect(eligibility({ executionProof: { ...proof, virtualTimeUs: 0 } })).toBe(false);
    expect(eligibility({ runtimeStatus: "error" })).toBe(false);
  });
});
