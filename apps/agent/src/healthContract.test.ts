import { describe, expect, it } from "vitest";
import {
  AGENT_HEALTH_CONTRACT_VERSION,
  AGENT_HEALTH_IDENTITY,
  createAgentHealthPayload
} from "./healthContract";

describe("local-agent health contract", () => {
  it("publishes one versioned loopback identity with explicit pairing and upload controls", () => {
    expect(
      createAgentHealthPayload({
        port: 48123,
        allowedOrigins: ["https://rupayon123.github.io", "abl://app"]
      })
    ).toEqual({
      ok: true,
      identity: AGENT_HEALTH_IDENTITY,
      healthContractVersion: AGENT_HEALTH_CONTRACT_VERSION,
      port: 48123,
      bindHost: "127.0.0.1",
      pairingRequired: true,
      uploadConfirmationRequired: true,
      allowedOrigins: ["https://rupayon123.github.io", "abl://app"]
    });
  });
});
