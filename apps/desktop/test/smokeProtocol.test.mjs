import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "vitest";
import {
  completeOwnedSmokeShutdown,
  createShutdownReceipt,
  validateFunctionalSmokeEvidence,
  validateShutdownReceipt,
  validateSmokeOutcome,
  validateSmokeRunId,
  waitForStableClosedPort
} from "../src/smokeProtocol.mjs";

const RUN_ID = "0123456789abcdef0123456789abcdef";
const PORT = 48123;

function functionalStdout({ port = PORT, cliReady = true, compilerReady = true } = {}) {
  return [
    `ABL_DESKTOP_AGENT_OK source=bundled health=ready cli=${cliReady ? "ready" : "blocked"} compiler=${compilerReady ? "ready" : "blocked"} port=${port}`,
    `ABL_DESKTOP_SMOKE_OK Arduino Blocks Lab abl://app/index.html?agentPort=${port} root-text=1420`,
    "ABL_DESKTOP_GENERATED_CODE_OK language=Arduino-C++ editor=900x700 worker-factory=local-configured remote-executable=0",
    `ABL_DESKTOP_RENDERER_AGENT_OK port=${port} identity=arduino-blocks-lab.local-agent contract=1 rpc=agent.health`
  ].join("\n");
}

function completeStdout({ runId = RUN_ID, port = PORT, compilerReady = true } = {}) {
  return `${functionalStdout({ port, compilerReady })}\n${createShutdownReceipt({ runId, port })}\n`;
}

function completeOutcome(overrides = {}) {
  return {
    stdout: completeStdout(),
    runId: RUN_ID,
    port: PORT,
    requireCompiler: true,
    exitCode: 0,
    signal: null,
    portClosed: true,
    timedOut: false,
    forcedByHarness: false,
    ...overrides
  };
}

test("smoke run IDs are exactly 32 lowercase hexadecimal characters", () => {
  assert.equal(validateSmokeRunId(RUN_ID), RUN_ID);
  for (const invalid of [
    "0123456789abcdef0123456789abcde",
    "0123456789abcdef0123456789abcdef0",
    "0123456789ABCDEF0123456789ABCDEF",
    "g123456789abcdef0123456789abcdef",
    " 0123456789abcdef0123456789abcdef",
    undefined
  ]) {
    assert.throws(() => validateSmokeRunId(invalid), /32 lowercase hexadecimal/i);
  }
});

test("shutdown receipt binds the exact run ID and isolated helper port", () => {
  const expected = `ABL_DESKTOP_SMOKE_SHUTDOWN_READY run=${RUN_ID} port=${PORT} helper=stopped window=destroyed`;
  assert.equal(createShutdownReceipt({ runId: RUN_ID, port: PORT }), expected);
  assert.equal(validateShutdownReceipt({ stdout: `${expected}\n`, runId: RUN_ID, port: PORT }), expected);
  assert.throws(
    () => validateShutdownReceipt({ stdout: completeStdout({ runId: "11111111111111111111111111111111" }), runId: RUN_ID, port: PORT }),
    /exact shutdown receipt/i
  );
  assert.throws(
    () => validateShutdownReceipt({ stdout: completeStdout({ port: PORT + 1 }), runId: RUN_ID, port: PORT }),
    /exact shutdown receipt/i
  );
});

test("owned smoke shutdown stops the helper before destroying the window and emitting its receipt", async () => {
  const events = [];
  let destroyed = false;
  const receipt = await completeOwnedSmokeShutdown({
    localAgent: {
      source: "bundled",
      owned: true,
      stop: async () => events.push("helper-stopped")
    },
    mainWindow: {
      destroy: () => {
        events.push("window-destroyed");
        destroyed = true;
      },
      isDestroyed: () => {
        events.push("window-checked");
        return destroyed;
      }
    },
    runId: RUN_ID,
    port: PORT,
    emit: (line) => events.push(line)
  });

  assert.equal(receipt, createShutdownReceipt({ runId: RUN_ID, port: PORT }));
  assert.deepEqual(events, [
    "helper-stopped",
    "window-destroyed",
    "window-checked",
    receipt
  ]);
});

test("owned smoke shutdown emits no receipt after partial cleanup", async () => {
  let destroyed = false;
  const emitted = [];
  await assert.rejects(
    completeOwnedSmokeShutdown({
      localAgent: {
        source: "bundled",
        owned: true,
        stop: async () => {
          throw new Error("stop failed");
        }
      },
      mainWindow: {
        destroy: () => { destroyed = true; },
        isDestroyed: () => destroyed
      },
      runId: RUN_ID,
      port: PORT,
      emit: (line) => emitted.push(line)
    }),
    /stop failed/
  );
  assert.equal(destroyed, false);
  assert.deepEqual(emitted, []);

  await assert.rejects(
    completeOwnedSmokeShutdown({
      localAgent: { source: "bundled", owned: true, stop: async () => {} },
      mainWindow: { destroy: () => {}, isDestroyed: () => false },
      runId: RUN_ID,
      port: PORT,
      emit: (line) => emitted.push(line)
    }),
    /BrowserWindow was destroyed/i
  );
  assert.deepEqual(emitted, []);
});

test("functional evidence requires every renderer, generated-code, and bundled-helper marker", () => {
  const evidence = validateFunctionalSmokeEvidence({
    stdout: functionalStdout(),
    port: PORT,
    requireCompiler: true
  });
  assert.deepEqual(evidence, {
    bundledAgent: true,
    generatedCode: true,
    rendererAgent: true,
    rendererBoot: true,
    compiler: "verified"
  });

  assert.throws(
    () => validateFunctionalSmokeEvidence({
      stdout: functionalStdout().replace(" remote-executable=0", ""),
      port: PORT,
      requireCompiler: true
    }),
    /generated-code/i
  );
  assert.throws(
    () => validateFunctionalSmokeEvidence({
      stdout: functionalStdout({ cliReady: true, compilerReady: false }),
      port: PORT,
      requireCompiler: true
    }),
    /compiler/i
  );
  assert.throws(
    () => validateFunctionalSmokeEvidence({
      stdout: functionalStdout({ cliReady: false, compilerReady: false }),
      port: PORT,
      requireCompiler: false
    }),
    /bundled helper/i
  );
  assert.deepEqual(
    validateFunctionalSmokeEvidence({
      stdout: functionalStdout({ cliReady: true, compilerReady: false }),
      port: PORT,
      requireCompiler: false
    }),
    {
      bundledAgent: true,
      generatedCode: true,
      rendererAgent: true,
      rendererBoot: true,
      compiler: "not-required"
    }
  );
});

test("missing shutdown receipt cannot pass even after functional evidence", () => {
  assert.throws(
    () => validateSmokeOutcome(completeOutcome({ stdout: functionalStdout() })),
    /exact shutdown receipt/i
  );
});

test("an early or externally signaled child exit cannot pass", () => {
  assert.throws(
    () => validateSmokeOutcome(completeOutcome({ exitCode: null, signal: "SIGTERM" })),
    /unexpected signal SIGTERM/i
  );
  assert.throws(
    () => validateSmokeOutcome(completeOutcome({ exitCode: 1 })),
    /exit 1/i
  );
});

test("an open helper-listener gate cannot pass", () => {
  assert.throws(
    () => validateSmokeOutcome(completeOutcome({ portClosed: false })),
    /stable.*closed/i
  );
});

test("timeout cleanup remains a failed smoke even when the harness sent SIGKILL", () => {
  assert.throws(
    () => validateSmokeOutcome(completeOutcome({
      exitCode: null,
      signal: "SIGKILL",
      timedOut: true,
      forcedByHarness: true
    })),
    /timed out/i
  );
});

test("harness SIGKILL is accepted only after all functional, receipt, and port gates", () => {
  const forced = validateSmokeOutcome(completeOutcome({
    exitCode: null,
    signal: "SIGKILL",
    forcedByHarness: true
  }));
  assert.deepEqual(forced, {
    ok: true,
    forcedFixtureReap: true,
    exitMode: "forced-smoke-fixture",
    shutdownReceipt: createShutdownReceipt({ runId: RUN_ID, port: PORT })
  });

  assert.throws(
    () => validateSmokeOutcome(completeOutcome({
      exitCode: null,
      signal: "SIGKILL",
      forcedByHarness: false
    })),
    /not initiated by the smoke harness/i
  );
  assert.throws(
    () => validateSmokeOutcome(completeOutcome({
      exitCode: null,
      signal: "SIGKILL",
      forcedByHarness: true,
      portClosed: false
    })),
    /stable.*closed/i
  );
});

test("a clean zero exit passes after all protocol gates", () => {
  assert.deepEqual(validateSmokeOutcome(completeOutcome()), {
    ok: true,
    forcedFixtureReap: false,
    exitMode: "natural",
    shutdownReceipt: createShutdownReceipt({ runId: RUN_ID, port: PORT })
  });
});

test("loopback closure probe rejects an open listener and requires stable refusals", async () => {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.equal(typeof address, "object");
  const port = address.port;

  assert.equal(await waitForStableClosedPort({
    port,
    consecutiveRefusals: 3,
    maxAttempts: 3,
    intervalMs: 1,
    connectTimeoutMs: 50
  }), false);

  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));

  assert.equal(await waitForStableClosedPort({
    port,
    consecutiveRefusals: 3,
    maxAttempts: 6,
    intervalMs: 1,
    connectTimeoutMs: 50
  }), true);
});
