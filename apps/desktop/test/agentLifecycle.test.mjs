import assert from "node:assert/strict";
import path from "node:path";
import { test } from "vitest";
import {
  AGENT_HEALTH_CONTRACT_VERSION,
  AGENT_HEALTH_IDENTITY,
  BUNDLED_ARDUINO_CLI_COMMIT,
  BUNDLED_ARDUINO_CLI_VERSION,
  BUNDLED_ARDUINO_UNO_PROFILE,
  arduinoCliCandidates,
  collectAgentDiagnostics,
  describeHardwareReadiness,
  discoverArduinoCli,
  startLocalAgent,
  validateArduinoCliIdentity,
  validateAgentHealthPayload
} from "../src/agentLifecycle.mjs";
import {
  AGENT_HEALTH_CONTRACT_VERSION as PUBLISHED_AGENT_HEALTH_CONTRACT_VERSION,
  AGENT_HEALTH_IDENTITY as PUBLISHED_AGENT_HEALTH_IDENTITY
} from "../../agent/src/healthContract.ts";

function compatibleHealth(port = 47631) {
  return {
    ok: true,
    identity: AGENT_HEALTH_IDENTITY,
    healthContractVersion: AGENT_HEALTH_CONTRACT_VERSION,
    port,
    bindHost: "127.0.0.1",
    pairingRequired: true,
    uploadConfirmationRequired: true,
    allowedOrigins: ["https://rupayon123.github.io", "abl://app"]
  };
}

function exactCompilerCapabilities(profile = BUNDLED_ARDUINO_UNO_PROFILE) {
  return {
    contractVersion: "1.0.0",
    targets: [
      {
        fqbn: "arduino:avr:uno",
        toolchainProfile: profile,
        compiler: "avr-g++",
        compilerVersion: "7.3.0-atmel3.6.1-arduino7",
        libraries: []
      }
    ]
  };
}

test("desktop and bundled agent agree on the versioned health identity", () => {
  assert.equal(AGENT_HEALTH_IDENTITY, PUBLISHED_AGENT_HEALTH_IDENTITY);
  assert.equal(AGENT_HEALTH_CONTRACT_VERSION, PUBLISHED_AGENT_HEALTH_CONTRACT_VERSION);
});

test("packaged Arduino CLI discovery is confined to the signed bundled resource", () => {
  const resourcesPath = path.resolve("/Applications/Arduino Blocks Lab.app/Contents/Resources");
  const candidates = arduinoCliCandidates({
    resourcesPath,
    isPackaged: true,
    platform: "darwin",
    env: {
      ARDUINO_CLI_PATH: "/custom/arduino-cli",
      PATH: "/first/bin:/second/bin"
    }
  });

  assert.deepEqual(candidates, [
    path.join(resourcesPath, "arduino-toolchain", "bin", "arduino-cli")
  ]);
});

test("development desktop discovery uses the same generated verified CLI resource", () => {
  const candidates = arduinoCliCandidates({
    appPath: "/workspace/apps/desktop",
    resourcesPath: "/Applications/Electron.app/Contents/Resources",
    isPackaged: false,
    platform: "darwin",
    env: { PATH: "" }
  });

  assert.equal(candidates[0], "/workspace/apps/desktop/generated/arduino-toolchain/bin/arduino-cli");
  assert.equal(candidates.includes("/Applications/Electron.app/Contents/Resources/arduino-toolchain/bin/arduino-cli"), false);
});

test("Arduino CLI discovery returns the first executable that answers version", async () => {
  const attempted = [];
  const result = await discoverArduinoCli({
    candidates: ["/missing/arduino-cli", "/ready/arduino-cli", "/later/arduino-cli"],
    probe: async (candidate) => {
      attempted.push(candidate);
      if (candidate !== "/ready/arduino-cli") throw new Error("not executable");
      return "arduino-cli Version: 1.5.1";
    }
  });

  assert.deepEqual(attempted, ["/missing/arduino-cli", "/ready/arduino-cli"]);
  assert.deepEqual(result, {
    path: "/ready/arduino-cli",
    version: "arduino-cli Version: 1.5.1"
  });
});

test("packaged Arduino CLI identity requires the exact application, version, and commit", () => {
  const exact = {
    Application: "arduino-cli",
    VersionString: BUNDLED_ARDUINO_CLI_VERSION,
    Commit: BUNDLED_ARDUINO_CLI_COMMIT
  };
  assert.deepEqual(validateArduinoCliIdentity(exact, { exactBundled: true }), {
    version: BUNDLED_ARDUINO_CLI_VERSION,
    commit: BUNDLED_ARDUINO_CLI_COMMIT
  });

  for (const payload of [
    { ...exact, Application: "lookalike" },
    { ...exact, VersionString: "1.5.0" },
    { ...exact, Commit: "other" },
    { Application: "arduino-cli", VersionString: BUNDLED_ARDUINO_CLI_VERSION },
    "not-json"
  ]) {
    assert.throws(
      () => validateArduinoCliIdentity(payload, { exactBundled: true }),
      /Arduino CLI identity/i
    );
  }
});

test("desktop diagnostics prove health, CLI status, and compiler.describe through a paired session", async () => {
  const requests = [];
  const fetchImpl = async (url, options = {}) => {
    requests.push({ url, options });
    if (url.endsWith("/health")) return jsonResponse(compatibleHealth());
    if (url.endsWith("/session")) return jsonResponse({ ok: true, data: { token: "desktop-token" } });
    const body = JSON.parse(options.body);
    if (body.method === "agent.status") {
      return jsonResponse({
        ok: true,
        data: {
          available: true,
          cli: "/opt/homebrew/bin/arduino-cli",
          version: { Application: "arduino-cli", VersionString: "1.5.1", Commit: "01f3d4f2b" }
        }
      });
    }
    if (body.method === "compiler.describe") {
      return jsonResponse({ ok: true, data: exactCompilerCapabilities() });
    }
    throw new Error(`Unexpected request ${url}`);
  };

  const diagnostics = await collectAgentDiagnostics({
    baseUrl: "http://127.0.0.1:47631",
    fetchImpl
  });

  assert.equal(diagnostics.agentReady, true);
  assert.equal(diagnostics.cliReady, true);
  assert.equal(diagnostics.compilerReady, true);
  assert.equal(diagnostics.toolchainProfile, BUNDLED_ARDUINO_UNO_PROFILE);
  const rpcRequests = requests.filter(({ url }) => url.endsWith("/rpc"));
  assert.equal(rpcRequests.length, 2);
  for (const { options } of rpcRequests) {
    assert.equal(options.headers.Origin, "abl://app");
    assert.equal(options.headers["X-ABL-Session"], "desktop-token");
  }
});

test("desktop diagnostics reject a successful compiler.describe without the exact Uno target profile", async () => {
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/health")) return jsonResponse(compatibleHealth());
    if (url.endsWith("/session")) return jsonResponse({ ok: true, data: { token: "desktop-token" } });
    const method = JSON.parse(options.body).method;
    if (method === "agent.status") {
      return jsonResponse({
        ok: true,
        data: {
          available: true,
          cli: "/opt/homebrew/bin/arduino-cli",
          version: { Application: "arduino-cli", VersionString: "1.5.1", Commit: "01f3d4f2b" }
        }
      });
    }
    if (method === "compiler.describe") {
      return jsonResponse({ ok: true, data: exactCompilerCapabilities("arduino-cli-1.5.1/arduino-avr-1.8.7") });
    }
    throw new Error(`Unexpected request ${url}`);
  };

  const diagnostics = await collectAgentDiagnostics({
    baseUrl: "http://127.0.0.1:47631",
    fetchImpl
  });

  assert.equal(diagnostics.agentReady, true);
  assert.equal(diagnostics.cliReady, true);
  assert.equal(diagnostics.compilerReady, false);
  assert.match(diagnostics.compilerError, /exact .*Uno.*profile/i);
});

test("packaged diagnostics reject a helper using any CLI outside the exact bundled resource", async () => {
  const expectedCliPath = "/Applications/Arduino Blocks Lab.app/Contents/Resources/arduino-toolchain/bin/arduino-cli";
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/health")) return jsonResponse(compatibleHealth());
    if (url.endsWith("/session")) return jsonResponse({ ok: true, data: { token: "desktop-token" } });
    const method = JSON.parse(options.body).method;
    if (method === "agent.status") {
      return jsonResponse({
        ok: true,
        data: {
          available: true,
          cli: "/opt/homebrew/bin/arduino-cli",
          version: { Application: "arduino-cli", VersionString: "1.5.1", Commit: "01f3d4f2b" }
        }
      });
    }
    throw new Error(`Unexpected request ${url}`);
  };

  const diagnostics = await collectAgentDiagnostics({
    baseUrl: "http://127.0.0.1:47631",
    expectedCliPath,
    exactBundledCli: true,
    fetchImpl
  });

  assert.equal(diagnostics.agentReady, true);
  assert.equal(diagnostics.cliReady, false);
  assert.equal(diagnostics.compilerReady, false);
  assert.match(diagnostics.cliError, /bundled Arduino CLI path/i);
});

test("desktop accepts only the exact versioned loopback health contract", () => {
  assert.deepEqual(validateAgentHealthPayload(compatibleHealth(48123), 48123), compatibleHealth(48123));

  for (const [label, payload] of [
    ["identity", { ...compatibleHealth(48123), identity: "other-agent" }],
    ["version", { ...compatibleHealth(48123), healthContractVersion: 2 }],
    ["port", { ...compatibleHealth(48123), port: 47631 }],
    ["bind host", { ...compatibleHealth(48123), bindHost: "0.0.0.0" }],
    ["pairing", { ...compatibleHealth(48123), pairingRequired: false }],
    ["confirmation", { ...compatibleHealth(48123), uploadConfirmationRequired: false }],
    ["desktop origin", { ...compatibleHealth(48123), allowedOrigins: ["https://rupayon123.github.io"] }]
  ]) {
    assert.throws(
      () => validateAgentHealthPayload(payload, 48123),
      /incompatible/i,
      `${label} mismatch must fail closed`
    );
  }
});

test("readiness copy keeps simulation available and treats a missing bundled CLI as an app repair", () => {
  const presentation = describeHardwareReadiness({
    agentReady: true,
    cliReady: false,
    compilerReady: false,
    cliError: "spawn arduino-cli ENOENT"
  });

  assert.equal(presentation.kind, "blocked");
  assert.match(presentation.title, /Bundled Arduino tools need repair/);
  assert.match(presentation.message, /Virtual Arduino simulation is ready/);
  assert.match(presentation.detail, /includes Arduino CLI 1\.5\.1/);
  assert.match(presentation.detail, /no repository clone/i);
  assert.match(presentation.detail, /no .*Node\.js.*npm.*Terminal/i);
  assert.match(presentation.detail, /Reinstall this desktop build/i);
});

test("compiler setup copy keeps readiness blocked and names the Apple Silicon system boundary", () => {
  const presentation = describeHardwareReadiness({
    agentReady: true,
    cliReady: true,
    compilerReady: false,
    compilerError: "exec format error"
  });

  assert.equal(presentation.kind, "setup");
  assert.match(presentation.title, /Uno toolchain setup is needed/);
  assert.match(presentation.detail, /Hardware setup in Test or Upload/i);
  assert.match(presentation.detail, /Rosetta/);
  assert.match(presentation.detail, /native profile/i);
});

test("the requested diagnostic reports compiler readiness and points to Upload for hardware checks", () => {
  const presentation = describeHardwareReadiness({
    agentReady: true,
    cliReady: true,
    compilerReady: true,
    toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8/native-avr-gcc-15.1.0-ctags-5.8-arduino11"
  });
  assert.equal(presentation.title, "Uno compiler ready");
  assert.match(presentation.message, /check the upload tool and USB board in Upload/);
  assert.match(presentation.detail, /Verified compiler profile: .*native-avr-gcc-15.1.0/);
});

test("desktop imports its packaged agent when no helper is already listening and owns its shutdown", async () => {
  const env = {};
  let healthChecks = 0;
  let importedUrl = "";
  let stopped = false;
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/health")) {
      healthChecks += 1;
      if (healthChecks === 1) throw new Error("offline");
      return jsonResponse(compatibleHealth(48123));
    }
    if (url.endsWith("/session")) return jsonResponse({ ok: true, data: { token: "token" } });
    const method = JSON.parse(options.body).method;
    if (method === "agent.status") return jsonResponse({ ok: true, data: { available: false, cli: "arduino-cli", error: "missing" } });
    if (method === "compiler.describe") throw new Error("compiler.describe should not run without CLI");
    throw new Error(`Unexpected request ${url}`);
  };

  const runtime = await startLocalAgent({
    appPath: "/desktop",
    resourcesPath: "/resources",
    isPackaged: true,
    port: 48123,
    env,
    fetchImpl,
    discoverCli: async () => undefined,
    importModule: async (url) => {
      importedUrl = url;
      return {
        agentReady: Promise.resolve(),
        stopAgent: async () => {
          stopped = true;
        }
      };
    },
    wait: async () => {}
  });

  assert.equal(runtime.source, "bundled");
  assert.equal(runtime.owned, true);
  assert.match(importedUrl, /agent-runtime\/agent\.mjs/);
  assert.equal(env.ABL_AGENT_PORT, "48123");
  assert.equal(runtime.diagnostics.agentReady, true);
  assert.equal(runtime.diagnostics.cliReady, false);
  assert.equal(env.ARDUINO_CLI_PATH, "/resources/arduino-toolchain/bin/arduino-cli");
  assert.equal(env.ABL_EXPECTED_ARDUINO_CLI_VERSION, BUNDLED_ARDUINO_CLI_VERSION);
  assert.equal(env.ABL_EXPECTED_ARDUINO_CLI_COMMIT, BUNDLED_ARDUINO_CLI_COMMIT);
  await runtime.stop();
  assert.equal(stopped, true);
});

test("normal desktop startup verifies the packaged helper and CLI without invoking the compiler", async () => {
  const methods = [];
  const runtime = await startLocalAgent({
    appPath: "/desktop",
    resourcesPath: "/resources",
    isPackaged: true,
    verifyCompiler: false,
    fetchImpl: async (url, options = {}) => {
      if (url.endsWith("/health")) return jsonResponse(compatibleHealth());
      if (url.endsWith("/session")) return jsonResponse({ ok: true, data: { token: "token" } });
      const method = JSON.parse(options.body).method;
      methods.push(method);
      return jsonResponse({
        ok: true,
        data: {
          available: true,
          cli: "/resources/arduino-toolchain/bin/arduino-cli",
          version: { Application: "arduino-cli", VersionString: BUNDLED_ARDUINO_CLI_VERSION, Commit: BUNDLED_ARDUINO_CLI_COMMIT }
        }
      });
    }
  });

  assert.equal(runtime.source, "existing");
  assert.equal(runtime.diagnostics.cliReady, true);
  assert.equal(runtime.diagnostics.compilerReady, false);
  assert.equal(runtime.diagnostics.compilerDeferred, true);
  assert.deepEqual(methods, ["agent.status"]);
});

test("development desktop reuses a healthy external helper without importing or later stopping it", async () => {
  let imported = false;
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/health")) return jsonResponse(compatibleHealth());
    if (url.endsWith("/session")) return jsonResponse({ ok: true, data: { token: "token" } });
    const method = JSON.parse(options.body).method;
    if (method === "agent.status") return jsonResponse({ ok: true, data: { available: false, error: "missing" } });
    throw new Error(`Unexpected request ${url}`);
  };

  const runtime = await startLocalAgent({
    appPath: "/desktop",
    resourcesPath: "/resources",
    isPackaged: false,
    fetchImpl,
    importModule: async () => {
      imported = true;
      return {};
    }
  });

  assert.equal(runtime.source, "existing");
  assert.equal(runtime.owned, false);
  assert.equal(imported, false);
  await runtime.stop();
});

test("packaged desktop rejects an existing helper that does not use its bundled CLI", async () => {
  let imported = false;
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/health")) return jsonResponse(compatibleHealth());
    if (url.endsWith("/session")) return jsonResponse({ ok: true, data: { token: "token" } });
    const method = JSON.parse(options.body).method;
    if (method === "agent.status") {
      return jsonResponse({
        ok: true,
        data: {
          available: true,
          cli: "/opt/homebrew/bin/arduino-cli",
          version: { Application: "arduino-cli", VersionString: "1.5.1", Commit: "01f3d4f2b" }
        }
      });
    }
    throw new Error(`Unexpected request ${url}`);
  };

  const runtime = await startLocalAgent({
    appPath: "/desktop",
    resourcesPath: "/resources",
    isPackaged: true,
    fetchImpl,
    importModule: async () => {
      imported = true;
      return {};
    }
  });

  assert.equal(runtime.source, "failed");
  assert.equal(runtime.owned, false);
  assert.equal(runtime.diagnostics.agentReady, false);
  assert.match(runtime.diagnostics.agentError, /bundled Arduino CLI path/i);
  assert.equal(imported, false);
});

test("desktop fails closed without importing when an occupied port serves an incompatible helper", async () => {
  let imported = false;
  const runtime = await startLocalAgent({
    appPath: "/desktop",
    resourcesPath: "/resources",
    isPackaged: true,
    port: 48123,
    fetchImpl: async (url) => {
      if (url.endsWith("/health")) {
        return jsonResponse({ ...compatibleHealth(48123), uploadConfirmationRequired: false });
      }
      throw new Error(`Unexpected request ${url}`);
    },
    importModule: async () => {
      imported = true;
      return {};
    }
  });

  assert.equal(runtime.source, "failed");
  assert.equal(runtime.owned, false);
  assert.equal(runtime.diagnostics.agentReady, false);
  assert.match(runtime.diagnostics.agentError, /incompatible/i);
  assert.equal(imported, false);
});

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}
