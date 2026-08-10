import { spawn, type ChildProcess } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const cleanupRoots: string[] = [];
const children: ChildProcess[] = [];
const integrationTimeoutMs = 20_000;

async function unusedLoopbackPort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : undefined;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (!port) throw new Error("Could not allocate an agent test port.");
  return port;
}

async function waitForHealth(baseUrl: string, child: ChildProcess) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Agent fixture exited early with ${child.exitCode}.`);
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      // The loopback listener may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Agent fixture did not become healthy in time.");
}

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  await Promise.all(cleanupRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it("wrong bundled CLI identity disables status and blocks every hardware mutation", async () => {
  const root = await mkdtemp(join(tmpdir(), "abl-cli-identity-agent-"));
  cleanupRoots.push(root);
  const logPath = join(root, "calls.jsonl");
  const cliPath = join(root, "arduino-cli.mjs");
  const script = `#!${process.execPath}
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + "\\n");
if (args[0] === "version") {
  console.log(JSON.stringify({ Application: "arduino-cli", VersionString: "9.9.9", Commit: "wrong999" }));
} else {
  console.log(JSON.stringify({ unexpectedHardwareCommand: args }));
}
`;
  await writeFile(cliPath, script, { encoding: "utf8", mode: 0o700 });
  await chmod(cliPath, 0o700);

  const port = await unusedLoopbackPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs"), join(process.cwd(), "apps", "agent", "src", "index.ts")],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ABL_AGENT_PORT: String(port),
        ARDUINO_CLI_PATH: cliPath,
        ABL_EXPECTED_ARDUINO_CLI_VERSION: "1.5.1",
        ABL_EXPECTED_ARDUINO_CLI_COMMIT: "01f3d4f2b"
      },
      stdio: ["ignore", "ignore", "pipe"]
    }
  );
  children.push(child);
  await waitForHealth(baseUrl, child);

  const origin = "http://localhost:5173";
  const sessionResponse = await fetch(`${baseUrl}/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ client: "cli-identity-integration-test" })
  });
  const session = await sessionResponse.json() as { data: { token: string } };
  const rpc = (method: string, params: Record<string, unknown> = {}) => fetch(`${baseUrl}/rpc`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      "X-ABL-Session": session.data.token
    },
    body: JSON.stringify({ method, params })
  });

  const status = await (await rpc("agent.status")).json() as { data: { available: boolean; error: string } };
  expect(status.data.available).toBe(false);
  expect(status.data.error).toMatch(/identity.*hardware commands are disabled/i);

  const mutationResponse = await rpc("cores.install", { core: "arduino:avr", version: "1.8.8" });
  const mutation = await mutationResponse.json() as { ok: boolean; error: string };
  expect(mutationResponse.status).toBe(500);
  expect(mutation.ok).toBe(false);
  expect(mutation.error).toMatch(/identity.*hardware commands are disabled/i);

  const calls = (await readFile(logPath, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as string[]);
  expect(calls).toHaveLength(2);
  expect(calls.every((args) => args[0] === "version" && args.includes("json"))).toBe(true);
}, integrationTimeoutMs);
