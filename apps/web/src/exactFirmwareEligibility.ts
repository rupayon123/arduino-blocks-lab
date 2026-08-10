import type { FirmwareArtifact } from "./compilerAdapter";
import type { CompiledFirmwareExecutionProof, CompiledFirmwareRuntimeStatus } from "./useCompiledFirmwareRuntime";

export type ExactFirmwareExecutionEligibility = {
  artifact: FirmwareArtifact | null;
  artifactHash?: string;
  sourceHash?: string;
  fqbn: string;
  runtimeKey: string;
  runtimeStatus: CompiledFirmwareRuntimeStatus;
  executionProof: CompiledFirmwareExecutionProof | null;
};

export function isExactFirmwareExecutionProven({
  artifact,
  artifactHash,
  sourceHash,
  fqbn,
  runtimeKey,
  runtimeStatus,
  executionProof
}: ExactFirmwareExecutionEligibility) {
  if (!artifact || !artifactHash || !sourceHash || !executionProof || runtimeStatus === "error") return false;
  return (
    executionProof.virtualTimeUs > 0 &&
    executionProof.artifactHash === artifactHash &&
    executionProof.artifactRequestId === artifact.requestId &&
    executionProof.sourceHash === sourceHash &&
    executionProof.sourceHash === artifact.manifest.sourceHash &&
    executionProof.fqbn === fqbn &&
    executionProof.fqbn === artifact.manifest.fqbn &&
    executionProof.runtimeKey === runtimeKey
  );
}
