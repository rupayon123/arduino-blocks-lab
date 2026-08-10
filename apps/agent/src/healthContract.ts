export const AGENT_HEALTH_IDENTITY = "arduino-blocks-lab.local-agent" as const;
export const AGENT_HEALTH_CONTRACT_VERSION = 1 as const;
export const AGENT_BIND_HOST = "127.0.0.1" as const;

export type AgentHealthPayload = {
  ok: true;
  identity: typeof AGENT_HEALTH_IDENTITY;
  healthContractVersion: typeof AGENT_HEALTH_CONTRACT_VERSION;
  port: number;
  bindHost: typeof AGENT_BIND_HOST;
  pairingRequired: true;
  uploadConfirmationRequired: true;
  allowedOrigins: string[];
};

export function createAgentHealthPayload({
  port,
  allowedOrigins
}: {
  port: number;
  allowedOrigins: readonly string[];
}): AgentHealthPayload {
  return {
    ok: true,
    identity: AGENT_HEALTH_IDENTITY,
    healthContractVersion: AGENT_HEALTH_CONTRACT_VERSION,
    port,
    bindHost: AGENT_BIND_HOST,
    pairingRequired: true,
    uploadConfirmationRequired: true,
    allowedOrigins: [...allowedOrigins]
  };
}
