import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const uno = {
  port: { address: "uno-test-port", protocol: "serial" },
  matching_boards: [{ fqbn: "arduino:avr:uno", name: "Arduino Uno" }]
};
const mega = {
  port: { address: "mega-test-port", protocol: "serial" },
  matching_boards: [{ fqbn: "arduino:avr:mega", name: "Arduino Mega" }]
};
const unidentified = { port: { address: "other-test-port", protocol: "serial" } };
const ready = {
  targets: [{ fqbn: "arduino:avr:uno", compiler: "avr-g++", compilerVersion: "15.1.0", toolchainProfile: "test-uno-profile" }]
};

async function runPreflight(ports, compiler, uploaderReady = true, unoUploader) {
  const calls = [];
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/health") {
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    if (request.url === "/session") {
      response.end(JSON.stringify({ ok: true, data: { token: "fixture" } }));
      return;
    }
    if (request.url !== "/rpc" || request.headers["x-abl-session"] !== "fixture") {
      response.writeHead(401).end(JSON.stringify({ ok: false }));
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { method } = JSON.parse(Buffer.concat(chunks));
    calls.push(method);
    const reply = {
      "agent.status": { available: true, cli: "fixture", unoUploader },
      "boards.detect": { detected_ports: ports },
      "indexes.list": { urls: [] },
      "compiler.describe": compiler
    }[method];
    if (reply instanceof Error) {
      response.writeHead(503).end(JSON.stringify({ ok: false, error: reply.message }));
      return;
    }
    response.end(JSON.stringify({ ok: Boolean(reply), data: reply }));
  });
  const fixtureDir = await mkdtemp(join(tmpdir(), "abl-preflight-"));
  const cli = join(fixtureDir, "arduino-cli");
  try {
    await writeFile(join(fixtureDir, "board.json"), JSON.stringify({ build_properties: [`runtime.tools.avrdude.path=${fixtureDir}`] }));
    await writeFile(cli, `#!/bin/sh
case "$1" in
  version) printf '%s\n' 'Uno CLI fixture' ;;
  board) cat "$(dirname "$0")/board.json" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    if (uploaderReady) {
      await mkdir(join(fixtureDir, "bin"));
      await writeFile(join(fixtureDir, "bin", "avrdude"), "#!/bin/sh\nprintf 'Avrdude version 8.3\n'\n", { mode: 0o700 });
    }
    await promisify(server.listen.bind(server))(0, "127.0.0.1");
    const result = await promisify(execFile)("npm", ["run", "agent:preflight"], {
      env: { ...process.env, ARDUINO_CLI_PATH: cli, ABL_AGENT_PORT: String(server.address().port) },
      timeout: 12000
    });
    expect(calls).toEqual(["agent.status", "boards.detect", "indexes.list", "compiler.describe"]);
    return result.stdout;
  } finally {
    if (server.listening) await promisify(server.close.bind(server))();
    await rm(fixtureDir, { recursive: true, force: true });
  }
}

describe.skipIf(process.platform === "win32")("Uno bench preflight", { timeout: 15000 }, () => {
  it("emits readiness after serial Uno detection, a compiler setup build, and an executable uploader", async () => {
    const output = await runPreflight([uno, unidentified], ready);
    expect(output).toContain("board detection returned 2 port entries");
    expect(output).toContain("READY_FOR_REAL_UPLOAD_TEST=1");
  });

  it("reports recognized ports and the actual compiler failure without emitting readiness", async () => {
    const output = await runPreflight([uno], new Error("Bad CPU type in executable"));
    expect(output).toContain("recognized Uno at uno-test-port");
    expect(output).toContain("Bad CPU type in executable");
    expect(output).not.toContain("READY_FOR_REAL_UPLOAD_TEST");
  });

  it("keeps the bench blocked when the compiler runs and the uploader cannot start", async () => {
    const output = await runPreflight([uno], ready, false);
    expect(output).toContain("Uno compiler passed its setup build");
    expect(output).toContain("Uno upload tool is unavailable");
    expect(output).not.toContain("READY_FOR_REAL_UPLOAD_TEST");
  });

  it("checks the paired helper's native uploader instead of the stock Arduino CLI tool", async () => {
    const native = {
      targets: [{ ...ready.targets[0], toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8/native-avr-gcc-15.1.0-ctags-5.8-arduino11" }]
    };
    const uploader = { kind: "native-avrdude", version: "8.3", integrity: "verified", startup: "ready" };
    const output = await runPreflight([uno], native, false, uploader);
    expect(output).toContain("native AVRDUDE 8.3");
    expect(output).toContain("READY_FOR_REAL_UPLOAD_TEST=1");
  });

  it("never falls back to a stock executable when the native uploader startup is unverified", async () => {
    const native = {
      targets: [{ ...ready.targets[0], toolchainProfile: "arduino-cli-1.5.1/arduino-avr-1.8.8/native-avr-gcc-15.1.0-ctags-5.8-arduino11" }]
    };
    const uploader = { kind: "native-avrdude", version: "8.3", integrity: "verified" };
    const output = await runPreflight([uno], native, true, uploader);
    expect(output).toContain("The paired helper has not verified native AVRDUDE startup.");
    expect(output).not.toContain("READY_FOR_REAL_UPLOAD_TEST");
  });

  it("does not let a Mega, an unidentified port, or a network Uno satisfy the USB check", async () => {
    const networkUno = { ...uno, port: { address: "uno-network-test", protocol: "network" } };
    const output = await runPreflight([mega, unidentified, networkUno], ready);
    expect(output).toContain("board detection returned 3 port entries");
    expect(output).toContain("No recognized USB Uno.");
    expect(output).not.toContain("READY_FOR_REAL_UPLOAD_TEST");
  });
});
