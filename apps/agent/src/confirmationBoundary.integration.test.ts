import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const agentEntry = join(repoRoot, "apps/agent/src/index.ts");
const tsxCli = join(repoRoot, "node_modules/tsx/dist/cli.mjs");
const publicOrigin = "https://rupayon123.github.io";

async function reservePort() {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a loopback test port.");
  await new Promise<void>((resolve, reject) => probe.close((error) => (error ? reject(error) : resolve())));
  return address.port;
}

async function startAgent(port: number) {
  const output: string[] = [];
  const child = spawn(process.execPath, [tsxCli, agentEntry], {
    cwd: repoRoot,
    env: {
      ...process.env,
      ABL_AGENT_PORT: String(port),
      ARDUINO_CLI_PATH: join(repoRoot, "does-not-exist", "arduino-cli")
    },
    stdio: "pipe"
  });
  child.stdout.on("data", (chunk) => output.push(chunk.toString()));
  child.stderr.on("data", (chunk) => output.push(chunk.toString()));

  const healthUrl = `http://127.0.0.1:${port}/health`;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Agent exited before startup:\n${output.join("")}`);
    try {
      const response = await fetch(healthUrl);
      if (response.ok) return child;
    } catch {
      // Cold-start transformation may still be in progress.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  child.kill("SIGKILL");
  throw new Error(`Agent did not become ready:\n${output.join("")}`);
}

async function stopAgent(child: ChildProcessWithoutNullStreams) {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 2_000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

describe("local upload confirmation HTTP boundary", () => {
  it(
    "prevents the allowlisted web app from reading or approving its own upload challenge",
    async () => {
      const port = await reservePort();
      const child = await startAgent(port);
      const agentOrigin = `http://127.0.0.1:${port}`;

      try {
        const sessionResponse = await fetch(`${agentOrigin}/session`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: publicOrigin },
          body: JSON.stringify({ client: "confirmation-boundary-test" })
        });
        expect(sessionResponse.status).toBe(200);
        const session = (await sessionResponse.json()) as { data: { token: string } };

        const uploadResponse = await fetch(`${agentOrigin}/rpc`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: publicOrigin,
            "X-ABL-Session": session.data.token
          },
          body: JSON.stringify({
            method: "sketch.upload",
            params: {
              name: "BoundaryTest",
              fqbn: "arduino:avr:uno",
              port: "/dev/cu.test",
              code: "void setup() {}\nvoid loop() {}"
            }
          })
        });
        expect(uploadResponse.status).toBe(409);
        const upload = (await uploadResponse.json()) as { confirmationUrl: string };

        const crossOriginRead = await fetch(upload.confirmationUrl, {
          headers: { Origin: publicOrigin, "Sec-Fetch-Site": "cross-site" }
        });
        expect(crossOriginRead.status).toBe(403);
        expect(crossOriginRead.headers.get("access-control-allow-origin")).toBeNull();

        for (const origin of [publicOrigin, "http://localhost:5173"]) {
          const crossOriginApproval = await fetch(upload.confirmationUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Origin: origin,
              "Sec-Fetch-Site": "cross-site"
            },
            body: new URLSearchParams({ decision: "approve", reviewToken: "r".repeat(43) })
          });
          expect(crossOriginApproval.status).toBe(403);
          expect(crossOriginApproval.headers.get("access-control-allow-origin")).toBeNull();
        }

        const originlessApproval = await fetch(upload.confirmationUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ decision: "approve", reviewToken: "r".repeat(43) })
        });
        expect(originlessApproval.status).toBe(403);

        const confirmationPage = await fetch(upload.confirmationUrl);
        expect(confirmationPage.status).toBe(200);
        const confirmationHtml = await confirmationPage.text();
        const token = confirmationHtml.match(/name="reviewToken" value="([A-Za-z0-9_-]{43})"/)?.[1];
        expect(token).toBeTruthy();

        const missingToken = await fetch(upload.confirmationUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: agentOrigin,
            "Sec-Fetch-Site": "same-origin"
          },
          body: new URLSearchParams({ decision: "approve" })
        });
        expect(missingToken.status).toBe(400);

        const localApproval = await fetch(upload.confirmationUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: agentOrigin,
            "Sec-Fetch-Site": "same-origin"
          },
          body: new URLSearchParams({ decision: "approve", reviewToken: token ?? "" })
        });
        expect(localApproval.status).toBe(200);
        expect(await localApproval.text()).toContain("Upload approved");
      } finally {
        await stopAgent(child);
      }
    },
    30_000
  );
});
