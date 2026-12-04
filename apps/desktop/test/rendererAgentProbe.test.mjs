import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createRendererAgentProbeScript,
  validateRendererAgentProbe
} from "../src/rendererAgentProbe.mjs";
import {
  AGENT_HEALTH_CONTRACT_VERSION,
  AGENT_HEALTH_IDENTITY
} from "../src/agentLifecycle.mjs";

test("renderer smoke probe targets the configured helper and performs health, session, and RPC requests", () => {
  const script = createRendererAgentProbeScript({ agentPort: 48123 });
  assert.match(script, /http:\/\/127\.0\.0\.1:48123\/health/);
  assert.match(script, /http:\/\/127\.0\.0\.1:48123\/session/);
  assert.match(script, /http:\/\/127\.0\.0\.1:48123\/rpc/);
  assert.match(script, /agent\.health/);
  assert.match(script, /Start with Blink/);
  assert.match(script, /Start another project/);
  assert.match(script, /Use Blink starter/);
  assert.match(script, /Generated code/);
  assert.match(script, /buttonTexts/);
  assert.match(script, /\.monaco-editor/);
  assert.match(script, /MonacoEnvironment/);
  assert.doesNotMatch(script, /127\.0\.0\.1:47631/);
});

test("renderer smoke probe result must prove the exact page and helper contract through RPC", () => {
  const result = {
    title: "Arduino Blocks Lab",
    url: "abl://app/index.html?agentPort=48123",
    workspaceUrl: "abl://app/index.html?agentPort=48123#workspace",
    rootTextLength: 100,
    generatedCode: {
      activeLanguage: "Arduino C++",
      editorWidth: 900,
      editorHeight: 700,
      codeText: "void setup() { pinMode(13, OUTPUT); } void loop() { digitalWrite(13, HIGH); }",
      workerFactoryConfigured: true,
      remoteExecutableUrls: []
    },
    health: {
      ok: true,
      identity: AGENT_HEALTH_IDENTITY,
      healthContractVersion: AGENT_HEALTH_CONTRACT_VERSION,
      port: 48123,
      bindHost: "127.0.0.1",
      pairingRequired: true,
      uploadConfirmationRequired: true,
      allowedOrigins: ["abl://app"]
    },
    rpc: {
      ok: true,
      method: "agent.health",
      data: {
        ok: true,
        identity: AGENT_HEALTH_IDENTITY,
        healthContractVersion: AGENT_HEALTH_CONTRACT_VERSION,
        port: 48123,
        bindHost: "127.0.0.1",
        pairingRequired: true,
        uploadConfirmationRequired: true,
        allowedOrigins: ["abl://app"]
      }
    }
  };

  assert.deepEqual(
    validateRendererAgentProbe(result, {
      agentPort: 48123,
      appEntryUrl: "abl://app/index.html?agentPort=48123"
    }),
    result
  );
  assert.throws(
    () => validateRendererAgentProbe({ ...result, rpc: { ...result.rpc, data: { ...result.rpc.data, port: 47631 } } }, {
      agentPort: 48123,
      appEntryUrl: "abl://app/index.html?agentPort=48123"
    }),
    /renderer.*helper/i
  );
  assert.throws(
    () => validateRendererAgentProbe({
      probeError: {
        name: "Error",
        message: "Monaco did not render",
        diagnostics: { buttonTexts: ["Start with Blink"] }
      }
    }, {
      agentPort: 48123,
      appEntryUrl: "abl://app/index.html?agentPort=48123"
    }),
    /packaged renderer probe threw Error: Monaco did not render.*Start with Blink/i
  );
  assert.throws(
    () => validateRendererAgentProbe({
      ...result,
      generatedCode: { ...result.generatedCode, editorHeight: 0 }
    }, {
      agentPort: 48123,
      appEntryUrl: "abl://app/index.html?agentPort=48123"
    }),
    /generated-code editor dimensions/i
  );
  assert.throws(
    () => validateRendererAgentProbe({
        ...result,
        generatedCode: {
          ...result.generatedCode,
          workerFactoryConfigured: false
        }
    }, {
      agentPort: 48123,
      appEntryUrl: "abl://app/index.html?agentPort=48123"
    }),
    /local Monaco worker factory/i
  );
});
