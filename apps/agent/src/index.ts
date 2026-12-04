import cors from "cors";
import express from "express";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { WebSocketServer, type WebSocket } from "ws";
import { boards } from "@abl/catalog";
import { extractPackageIndexUrls, normalizePackageIndexUrls } from "./boardIndexes";
import {
  assertExpectedArduinoCliIdentity,
  expectedArduinoCliIdentityFromEnv
} from "./cliIdentity";
import { CompilerBridgeError, LocalCompilerBridge, type FirmwareCompileRequest } from "./compilerBridge";
import { nativeUnoConfigFromEnv } from "./nativeUnoToolchain";
import { NATIVE_UNO_UPLOADER_VERSION, probeNativeUnoUploader, resolveNativeUnoUploader } from "./nativeUnoUploader";
import { CompilerRequestCoordinator } from "./compilerRequestCoordinator";
import { isLocalConfirmationPost } from "./confirmationBoundary";
import {
  FirmwareUploadError,
  LocalFirmwareUploader,
  firmwareManifestHash,
  validateFirmwareUploadRequest,
  type FirmwareUploadRequest
} from "./firmwareUpload";
import { renderAgentLandingPage, renderUploadConfirmationPage, type UploadConfirmationView } from "./landingPage";
import { AGENT_BIND_HOST, createAgentHealthPayload } from "./healthContract";
import { installExactLibraries } from "./libraryInstaller";
import { createAgentOriginPolicy, validateAgentWebAppUrl } from "./originPolicy";
import {
  MAX_RPC_BODY_BYTES,
  RpcValidationError,
  confirmationDecisionSchema,
  isExpensiveRpcMethod,
  parseRpcRequest,
  sessionRequestSchema,
  type RpcMethod
} from "./rpcProtocol";
import {
  AgentSessionStore,
  FixedWindowRateLimiter,
  UploadConfirmationStore,
  firmwareUploadActionDigest,
  sessionTokenFromHeader,
  sessionTokenFromWebSocketProtocols,
  uploadActionDigest,
  type AgentSession
} from "./securityBoundary";

const execFileAsync = promisify(execFile);
const BIND_HOST = AGENT_BIND_HOST;
const PORT = Number(process.env.ABL_AGENT_PORT ?? 47631);
const CLI = process.env.ARDUINO_CLI_PATH ?? "arduino-cli";
const EXPECTED_CLI_IDENTITY = expectedArduinoCliIdentityFromEnv(process.env);
const WEB_APP_URL = validateAgentWebAppUrl(process.env.ABL_WEB_APP_URL ?? "https://rupayon123.github.io/arduino-blocks-lab/");
const SETUP_DOCS_URL = "https://github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md";

if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) {
  throw new Error("ABL_AGENT_PORT must be an integer from 1024 to 65535.");
}
if (!CLI || CLI.length > 4096 || CLI.includes("\0")) {
  throw new Error("ARDUINO_CLI_PATH is invalid.");
}

const originPolicy = createAgentOriginPolicy({ agentPort: PORT, configuredOrigins: process.env.ABL_ALLOWED_ORIGINS });
const sessions = new AgentSessionStore();
const confirmations = new UploadConfirmationStore();
const requestLimiter = new FixedWindowRateLimiter(240, 60_000);
const sessionLimiter = new FixedWindowRateLimiter(12, 60_000);
const rpcLimiter = new FixedWindowRateLimiter(180, 60_000);
const expensiveRpcLimiter = new FixedWindowRateLimiter(30, 60_000);
const nativeUno = nativeUnoConfigFromEnv(process.env);
const nativeUploaderRoot = process.env.ABL_NATIVE_UNO_AVRDUDE_ROOT;
const resolveNativeUploader = nativeUploaderRoot === undefined
  ? undefined
  : () => resolveNativeUnoUploader(nativeUploaderRoot);
const compilerBridge = new LocalCompilerBridge({ cliPath: CLI, nativeUno });
const compilerRequests = new CompilerRequestCoordinator();
const firmwareUploader = new LocalFirmwareUploader({
  cliPath: CLI,
  resolveNativeUploader,
  // Upload checks installed identity against the existing artifact. It needs no compiler run.
  describeCapabilities: (options) => compilerBridge.describeCapabilities({ ...options, verifyExecutable: false })
});

type RpcResult = {
  ok: boolean;
  method?: string;
  data?: unknown;
  error?: string;
  code?: string;
  details?: string[];
  confirmationUrl?: string;
  expiresAt?: number;
};

type MonitorSession = {
  process: ChildProcessWithoutNullStreams;
  port: string;
  scope: string;
  fqbn?: string;
  baudRate?: number;
};

class ConfirmationRequiredError extends Error {
  readonly code = "CONFIRMATION_REQUIRED";

  constructor(
    readonly confirmationUrl: string,
    readonly expiresAt: number
  ) {
    super(`Approval is required before upload. Open ${confirmationUrl}, approve this exact board action, then click Upload again.`);
    this.name = "ConfirmationRequiredError";
  }
}

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 1024,
  handleProtocols(protocols) {
    return protocols.has("abl-v1") ? "abl-v1" : false;
  }
});
const sockets = new Set<WebSocket>();
const socketSessions = new Map<WebSocket, string>();
const socketScopes = new Map<WebSocket, string>();
const upgradeSessions = new WeakMap<object, AgentSession>();
const monitors = new Map<string, MonitorSession>();
let activeExpensiveOperations = 0;

function currentAgentHealth() {
  return createAgentHealthPayload({
    port: PORT,
    allowedOrigins: originPolicy.allowedOriginList()
  });
}

function requestScope(origin: string | undefined) {
  return originPolicy.sessionScope(origin);
}

function requestRateKey(origin: string | undefined) {
  return origin ? `origin:${origin}` : "local-tool";
}

function applyRateLimit(response: express.Response, decision: ReturnType<FixedWindowRateLimiter["check"]>) {
  if (decision.allowed) return true;
  response.setHeader("Retry-After", String(decision.retryAfterSeconds));
  response.status(429).json({ ok: false, code: "RATE_LIMITED", error: "Too many local-agent requests. Wait briefly and try again." });
  return false;
}

app.disable("x-powered-by");
app.use((request, response, next) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  response.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=()");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");

  if (request.path === "/confirm" || request.path.startsWith("/confirm/")) {
    const isOriginlessPageLoad =
      (request.method === "GET" || request.method === "HEAD") && request.headers.origin === undefined;
    const isAgentOrigin = isLocalConfirmationPost(
      {
        origin: typeof request.headers.origin === "string" ? request.headers.origin : undefined,
        host: typeof request.headers.host === "string" ? request.headers.host : undefined,
        secFetchSite:
          typeof request.headers["sec-fetch-site"] === "string"
            ? request.headers["sec-fetch-site"]
            : undefined
      },
      PORT
    );
    if (!isOriginlessPageLoad && !isAgentOrigin) {
      response
        .status(403)
        .type("text")
        .send("Upload decisions are accepted only from the confirmation page served by this local agent.");
      return;
    }
  }

  if (!originPolicy.isAllowedOrigin(request.headers.origin, request.headers.host)) {
    response.status(403).json({ ok: false, code: "ORIGIN_DENIED", error: "Origin is not allowed to use the Arduino Blocks Lab agent." });
    return;
  }
  if (!applyRateLimit(response, requestLimiter.check(requestRateKey(request.headers.origin)))) return;
  response.setHeader("Access-Control-Allow-Private-Network", "true");
  next();
});
const agentCors = cors({
  origin(origin, callback) {
    callback(null, originPolicy.isAllowedOrigin(origin) ? origin ?? false : false);
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "X-ABL-Session"],
  credentials: false,
  maxAge: 600
});
app.use((request, response, next) => {
  if (request.path === "/confirm" || request.path.startsWith("/confirm/")) {
    next();
    return;
  }
  agentCors(request, response, next);
});
app.use(express.json({ limit: MAX_RPC_BODY_BYTES, strict: true, type: "application/json" }));

server.on("upgrade", (request, socket, head) => {
  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? `${BIND_HOST}:${PORT}`}`);
  } catch {
    socket.destroy();
    return;
  }
  if (requestUrl.pathname !== "/events" || requestUrl.search) {
    socket.destroy();
    return;
  }
  if (!originPolicy.isAllowedOrigin(request.headers.origin, request.headers.host)) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }

  const token = sessionTokenFromWebSocketProtocols(request.headers["sec-websocket-protocol"]);
  const session = sessions.authenticate(token, requestScope(request.headers.origin));
  const sessionSocketCount = session ? [...socketSessions.values()].filter((id) => id === session.id).length : 0;
  if (!session) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  if (sockets.size >= 16 || sessionSocketCount >= 4) {
    socket.write("HTTP/1.1 429 Too Many Requests\r\nRetry-After: 10\r\n\r\n");
    socket.destroy();
    return;
  }

  upgradeSessions.set(request, session);
  wss.handleUpgrade(request, socket, head, (webSocket) => {
    wss.emit("connection", webSocket, request);
  });
});

function broadcast(payload: unknown, scope?: string) {
  const message = JSON.stringify(payload);
  for (const socket of sockets) {
    if (socket.readyState !== socket.OPEN || (scope && socketScopes.get(socket) !== scope)) continue;
    if (socket.bufferedAmount > 1024 * 1024) {
      socket.close(1013, "Event consumer is too slow");
      continue;
    }
    socket.send(message);
  }
}

wss.on("connection", (socket, request) => {
  const session = upgradeSessions.get(request);
  if (!session) {
    socket.close(1008, "Missing agent session");
    return;
  }
  sockets.add(socket);
  socketSessions.set(socket, session.id);
  socketScopes.set(socket, session.scope);
  const expiryTimer = setTimeout(() => socket.close(1008, "Agent session expired"), Math.max(1, session.expiresAt - Date.now()));
  socket.send(JSON.stringify({ type: "agent.ready", port: PORT }));
  socket.on("message", () => socket.close(1008, "Events socket is read-only"));
  socket.on("close", () => {
    clearTimeout(expiryTimer);
    sockets.delete(socket);
    socketSessions.delete(socket);
    socketScopes.delete(socket);
  });
});

async function runCli(args: string[], options: { timeout?: number } = {}) {
  try {
    const result = await execFileAsync(CLI, args, {
      timeout: options.timeout ?? 60_000,
      maxBuffer: 1024 * 1024 * 8,
      windowsHide: true
    });
    return { stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    const err = error as Error & { stdout?: string; stderr?: string; code?: number };
    throw new Error(`${err.message}\n${err.stderr ?? ""}\n${err.stdout ?? ""}`.trim());
  }
}

async function runCliJson(args: string[]) {
  const { stdout } = await runCli([...args, "--format", "json"]);
  if (!stdout.trim()) return null;
  return JSON.parse(stdout);
}

async function requireExpectedCliIdentity() {
  if (!EXPECTED_CLI_IDENTITY) return undefined;
  const result = await execFileAsync(CLI, ["version", "--format", "json"], {
    timeout: 5_000,
    maxBuffer: 128 * 1024,
    windowsHide: true
  });
  let identity: unknown;
  try {
    identity = JSON.parse(result.stdout);
  } catch {
    throw new Error("Arduino CLI identity response is not valid JSON; hardware commands are disabled.");
  }
  assertExpectedArduinoCliIdentity(identity, EXPECTED_CLI_IDENTITY);
  return identity;
}

async function cliStatus(checkNativeStartup = false) {
  try {
    const version = EXPECTED_CLI_IDENTITY
      ? await requireExpectedCliIdentity()
      : await runCliJson(["version"]);
    if (!nativeUno) return { available: true, cli: CLI, version };

    const uploader = await resolveNativeUploader?.().catch(() => undefined);
    const integrity = uploader ? "verified" : resolveNativeUploader ? "invalid" : "unconfigured";
    const startup = uploader && checkNativeStartup ? await probeNativeUnoUploader(uploader) : "not-checked";
    return {
      available: true, cli: CLI, version,
      unoUploader: { kind: "native-avrdude", version: NATIVE_UNO_UPLOADER_VERSION, integrity, startup }
    };
  } catch (error) {
    return {
      available: false,
      cli: CLI,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

function boardById(boardId?: unknown) {
  if (typeof boardId !== "string") return undefined;
  return boards.find((board) => board.id === boardId);
}

function coreFromFqbn(fqbn: string) {
  const [vendor, architecture] = fqbn.split(":");
  return vendor && architecture ? `${vendor}:${architecture}` : undefined;
}

async function ensureCore(fqbn: string) {
  const core = coreFromFqbn(fqbn);
  if (!core) return undefined;
  try {
    return await runCli(["core", "install", core], { timeout: 180_000 });
  } catch (error) {
    throw new Error(`Could not prepare board core ${core}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function safeSketchName(sketchName: string) {
  return sketchName.replace(/[^a-zA-Z0-9_]/g, "_") || "Sketch";
}

async function withSketchFile(sketchName: string, code: string, callback: (sketchDir: string) => Promise<unknown>) {
  const dir = await mkdtemp(join(tmpdir(), "abl-sketch-"));
  const safeName = safeSketchName(sketchName);
  const sketchDir = join(dir, safeName);
  await mkdir(sketchDir, { recursive: true });
  await writeFile(join(sketchDir, `${safeName}.ino`), code, { encoding: "utf8", mode: 0o600 });
  try {
    return await callback(sketchDir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function installLibraries(libraries: string[] = []) {
  const results = [];
  for (const name of libraries) {
    results.push(await runCli(["lib", "install", name], { timeout: 120_000 }));
  }
  return results;
}

async function installPinnedLibraries(libraries: string[] = []) {
  return installExactLibraries(libraries, runCli);
}

async function listPackageIndexUrls() {
  const config = await runCliJson(["config", "dump"]);
  return extractPackageIndexUrls(config);
}

async function addPackageIndexUrls(input: unknown) {
  const urls = normalizePackageIndexUrls(input);
  if (urls.length === 0) throw new Error("Add at least one Boards Manager package URL.");
  const existing = await listPackageIndexUrls();
  const missing = urls.filter((url) => !existing.includes(url));
  const result =
    missing.length > 0
      ? await runCli(["config", "add", "board_manager.additional_urls", ...missing], { timeout: 60_000 })
      : undefined;
  const update = await runCli(["core", "update-index"], { timeout: 180_000 });
  const configured = await listPackageIndexUrls();
  return { urls, added: missing, alreadyConfigured: urls.filter((url) => existing.includes(url)), configured, result, update };
}

async function handleRpc(
  method: RpcMethod,
  params: Record<string, unknown>,
  session: AgentSession,
  options: { signal?: AbortSignal } = {}
): Promise<unknown> {
  if (method !== "agent.health" && method !== "agent.status") {
    await requireExpectedCliIdentity();
  }
  switch (method) {
    case "agent.health":
      return { ...currentAgentHealth(), cli: CLI, boards };
    case "agent.status":
      return cliStatus(true);
    case "boards.list":
    case "boards.detect":
      return runCliJson(["board", "list"]);
    case "boards.search": {
      const query = params.query as string | undefined;
      await runCli(["core", "update-index"], { timeout: 180_000 });
      return runCliJson(query ? ["board", "listall", query] : ["board", "listall"]);
    }
    case "indexes.list":
      return { urls: await listPackageIndexUrls() };
    case "indexes.add":
      return addPackageIndexUrls(params.urls ?? params.url);
    case "indexes.update":
      return runCli(["core", "update-index"], { timeout: 180_000 });
    case "cores.install": {
      const core = params.core as string;
      const version = params.version as string | undefined;
      return runCli(["core", "install", version ? `${core}@${version}` : core], { timeout: 180_000 });
    }
    case "libraries.install":
      return installPinnedLibraries(params.libraries as string[]);
    case "compiler.describe":
      return compilerBridge.describeCapabilities({ signal: options.signal });
    case "compiler.compile": {
      const request = params as FirmwareCompileRequest;
      return compilerRequests.execute(session.id, request, { signal: options.signal }, (signal) =>
        compilerBridge.compile(request, { signal })
      );
    }
    case "firmware.upload": {
      const request = validateFirmwareUploadRequest(params as FirmwareUploadRequest);
      const manifestHash = firmwareManifestHash(request.artifact);
      const actionDigest = firmwareUploadActionDigest({
        sessionId: session.id,
        port: request.port,
        fqbn: request.fqbn,
        requestId: request.artifact.requestId,
        artifactHash: request.artifactHash,
        manifestHash,
        sourceHash: request.sourceHash,
        toolchainProfile: request.toolchainProfile
      });
      const confirmation = confirmations.check(session.id, actionDigest, {
        method: "firmware.upload",
        sketchName: request.artifact.requestId,
        board: request.fqbn,
        port: request.port,
        artifactHash: request.artifactHash
      });
      if (!confirmation.authorized) {
        const confirmationUrl = `http://${BIND_HOST}:${PORT}/confirm/${confirmation.confirmation.id}`;
        throw new ConfirmationRequiredError(confirmationUrl, confirmation.confirmation.expiresAt);
      }
      return firmwareUploader.upload(request, { signal: options.signal });
    }
    case "sketch.compile": {
      const code = params.code as string;
      const board = boardById(params.boardId);
      const fqbn = (params.fqbn as string | undefined) ?? board?.fqbn;
      if (!fqbn) throw new Error("Missing boardId or fqbn for compile.");
      const libraries = params.libraries as string[] | undefined;
      if (params.installCore !== false) await ensureCore(fqbn);
      if (libraries?.length) await installLibraries(libraries);
      return withSketchFile((params.name as string | undefined) ?? "ArduinoBlocksLab", code, async (sketchDir) =>
        runCli(["compile", "--fqbn", fqbn, sketchDir], { timeout: 180_000 })
      );
    }
    case "sketch.upload": {
      const code = params.code as string;
      const port = params.port as string;
      const board = boardById(params.boardId);
      const fqbn = (params.fqbn as string | undefined) ?? board?.fqbn;
      if (!fqbn) throw new Error("Missing boardId or fqbn for upload.");
      const sketchName = (params.name as string | undefined) ?? "ArduinoBlocksLab";
      const libraries = params.libraries as string[] | undefined;
      const installCore = params.installCore !== false;
      const actionDigest = uploadActionDigest({ sessionId: session.id, port, fqbn, sketchName, code, libraries, installCore });
      const confirmation = confirmations.check(session.id, actionDigest, {
        method: "sketch.upload",
        sketchName,
        board: fqbn,
        port
      });
      if (!confirmation.authorized) {
        const confirmationUrl = `http://${BIND_HOST}:${PORT}/confirm/${confirmation.confirmation.id}`;
        throw new ConfirmationRequiredError(confirmationUrl, confirmation.confirmation.expiresAt);
      }

      if (installCore) await ensureCore(fqbn);
      if (libraries?.length) await installLibraries(libraries);
      return withSketchFile(sketchName, code, async (sketchDir) => {
        await runCli(["compile", "--fqbn", fqbn, sketchDir], { timeout: 180_000 });
        return runCli(["upload", "-p", port, "--fqbn", fqbn, sketchDir], { timeout: 180_000 });
      });
    }
    case "serial.open": {
      const port = params.port as string;
      const fqbn = params.fqbn as string | undefined;
      const baudRate = params.baudRate as number | undefined;
      const existing = monitors.get(port);
      if (existing) {
        if (existing.scope !== session.scope) throw new Error(`Serial monitor ${port} is already in use by another paired app origin.`);
        return { port, alreadyOpen: true };
      }
      if (monitors.size >= 8) throw new Error("Too many serial monitors are open. Close one before opening another.");
      const args = ["monitor", "-p", port];
      if (fqbn) args.push("--fqbn", fqbn);
      if (baudRate) args.push("--config", `baudrate=${baudRate}`);
      const child = spawn(CLI, args, { stdio: "pipe", windowsHide: true });
      const monitor: MonitorSession = { process: child, port, scope: session.scope, fqbn, baudRate };
      monitors.set(port, monitor);
      child.stdout.on("data", (chunk) => broadcast({ type: "serial.data", port, data: chunk.toString() }, monitor.scope));
      child.stderr.on("data", (chunk) => broadcast({ type: "serial.error", port, data: chunk.toString() }, monitor.scope));
      child.stdin.on("error", (error) => broadcast({ type: "serial.error", port, data: error.message }, monitor.scope));
      child.on("error", (error) => {
        monitors.delete(port);
        broadcast({ type: "serial.error", port, data: error.message }, monitor.scope);
      });
      child.on("close", (code) => {
        monitors.delete(port);
        broadcast({ type: "serial.closed", port, code }, monitor.scope);
      });
      return { port, opened: true };
    }
    case "serial.write": {
      const port = params.port as string;
      const data = params.data as string;
      const monitor = monitors.get(port);
      if (!monitor) throw new Error(`Serial monitor is not open for ${port}`);
      if (monitor.scope !== session.scope) throw new Error(`Serial monitor ${port} belongs to another paired app origin.`);
      monitor.process.stdin.write(data);
      return { port, written: Buffer.byteLength(data, "utf8") };
    }
    case "serial.close": {
      const port = params.port as string;
      const monitor = monitors.get(port);
      if (!monitor) return { port, closed: false };
      if (monitor.scope !== session.scope) throw new Error(`Serial monitor ${port} belongs to another paired app origin.`);
      monitor.process.kill();
      monitors.delete(port);
      return { port, closed: true };
    }
  }
}

function confirmationView(id: string): UploadConfirmationView | undefined {
  const confirmation = confirmations.get(id);
  if (!confirmation) return undefined;
  return {
    id: confirmation.id,
    state: confirmation.state,
    sketchName: confirmation.summary.sketchName,
    board: confirmation.summary.board,
    port: confirmation.summary.port,
    artifactHash: confirmation.summary.artifactHash,
    reviewToken: confirmation.reviewToken,
    expiresAt: confirmation.expiresAt
  };
}

app.get("/health", (_request, response) => {
  response.json(currentAgentHealth());
});

app.get("/", async (_request, response) => {
  const status = await cliStatus();
  response.type("html").send(
    renderAgentLandingPage({
      port: PORT,
      cli: status.cli,
      cliAvailable: status.available,
      cliDetail: status.available ? "Arduino CLI is answering." : status.error,
      boardCount: boards.length,
      webAppUrl: WEB_APP_URL,
      docsUrl: SETUP_DOCS_URL,
      pendingConfirmations: confirmations.list().map((confirmation) => ({
        id: confirmation.id,
        state: confirmation.state,
        sketchName: confirmation.summary.sketchName,
        board: confirmation.summary.board,
        port: confirmation.summary.port,
        artifactHash: confirmation.summary.artifactHash,
        expiresAt: confirmation.expiresAt
      }))
    })
  );
});

app.post("/session", (request, response) => {
  if (!request.is("application/json")) {
    response.status(415).json({ ok: false, code: "CONTENT_TYPE_REQUIRED", error: "Use Content-Type: application/json." });
    return;
  }
  if (!applyRateLimit(response, sessionLimiter.check(requestRateKey(request.headers.origin)))) return;
  const parsed = sessionRequestSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ ok: false, code: "INVALID_REQUEST", error: "Session request must contain one bounded client name." });
    return;
  }
  const session = sessions.issue(requestScope(request.headers.origin), parsed.data.client);
  response.json({
    ok: true,
    data: {
      token: session.token,
      expiresAt: session.expiresAt
    }
  });
});

app.get("/confirm/:id", (request, response) => {
  const view = confirmationView(request.params.id);
  if (!view) {
    response.status(404).type("text").send("This upload confirmation is missing or expired. Return to Arduino Blocks Lab and request upload again.");
    return;
  }
  response.type("html").send(renderUploadConfirmationPage(view));
});

app.post("/confirm/:id", express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 }), (request, response) => {
  if (
    !isLocalConfirmationPost(
      {
        origin: typeof request.headers.origin === "string" ? request.headers.origin : undefined,
        host: typeof request.headers.host === "string" ? request.headers.host : undefined,
        secFetchSite: typeof request.headers["sec-fetch-site"] === "string" ? request.headers["sec-fetch-site"] : undefined
      },
      PORT
    )
  ) {
    response.status(403).type("text").send("Upload approval must be submitted from this local confirmation page.");
    return;
  }
  const parsed = confirmationDecisionSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).type("text").send("Choose Approve or Deny from the local confirmation page.");
    return;
  }
  const decided = confirmations.decide(request.params.id, parsed.data.decision, parsed.data.reviewToken);
  if (!decided) {
    response.status(404).type("text").send("This upload confirmation is missing or expired. Nothing was written to the board.");
    return;
  }
  const view: UploadConfirmationView = {
    id: decided.id,
    state: decided.denied ? "denied" : "approved",
    sketchName: decided.summary.sketchName,
    board: decided.summary.board,
    port: decided.summary.port,
    artifactHash: decided.summary.artifactHash,
    expiresAt: decided.expiresAt
  };
  response.type("html").send(renderUploadConfirmationPage(view));
});

app.post("/rpc", async (request, response) => {
  if (!request.is("application/json")) {
    response.status(415).json({ ok: false, code: "CONTENT_TYPE_REQUIRED", error: "Use Content-Type: application/json." });
    return;
  }
  const token = sessionTokenFromHeader(request.headers["x-abl-session"]);
  const session = sessions.authenticate(token, requestScope(request.headers.origin));
  if (!session) {
    response.status(401).json({
      ok: false,
      code: "PAIRING_REQUIRED",
      error: "The local-agent session is missing or expired. Check the agent connection again, then retry."
    });
    return;
  }
  if (!applyRateLimit(response, rpcLimiter.check(session.id))) return;

  let parsed: ReturnType<typeof parseRpcRequest>;
  try {
    parsed = parseRpcRequest(request.body);
  } catch (error) {
    if (error instanceof RpcValidationError) {
      response.status(400).json({ ok: false, code: error.code, error: error.message, details: error.details });
      return;
    }
    throw error;
  }

  const { method, params } = parsed;
  if (isExpensiveRpcMethod(method) && !applyRateLimit(response, expensiveRpcLimiter.check(session.id))) return;
  const expensive = isExpensiveRpcMethod(method);
  if (expensive && activeExpensiveOperations >= 2) {
    response.status(429).setHeader("Retry-After", "2");
    response.json({ ok: false, method, code: "AGENT_BUSY", error: "The local agent is already handling two resource-heavy operations. Wait for one to finish." });
    return;
  }
  if (expensive) activeExpensiveOperations += 1;
  const operationController = new AbortController();
  const cancelDisconnectedOperation = () => {
    if (!response.writableEnded) operationController.abort();
  };
  response.once("close", cancelDisconnectedOperation);
  try {
    const data = await handleRpc(method, params, session, { signal: operationController.signal });
    if (response.destroyed) return;
    response.json({ ok: true, method, data } satisfies RpcResult);
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof ConfirmationRequiredError) {
      response.status(409).json({
        ok: false,
        method,
        code: error.code,
        error: error.message,
        confirmationUrl: error.confirmationUrl,
        expiresAt: error.expiresAt
      } satisfies RpcResult);
      return;
    }
    if (error instanceof CompilerBridgeError) {
      response.status(error.statusCode).json({
        ok: false,
        method,
        code: error.code,
        error: error.message
      } satisfies RpcResult);
      return;
    }
    if (error instanceof FirmwareUploadError) {
      response.status(error.statusCode).json({
        ok: false,
        method,
        code: error.code,
        error: error.message
      } satisfies RpcResult);
      return;
    }
    response.status(500).json({
      ok: false,
      method,
      code: "AGENT_OPERATION_FAILED",
      error: error instanceof Error ? error.message : String(error)
    } satisfies RpcResult);
  } finally {
    response.off("close", cancelDisconnectedOperation);
    if (expensive) activeExpensiveOperations -= 1;
  }
});

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  const parsedError = error as { type?: string; status?: number };
  if (parsedError.type === "entity.too.large" || parsedError.status === 413) {
    response.status(413).json({ ok: false, code: "REQUEST_TOO_LARGE", error: `Request bodies are limited to ${MAX_RPC_BODY_BYTES} bytes.` });
    return;
  }
  if (error instanceof SyntaxError) {
    response.status(400).json({ ok: false, code: "INVALID_JSON", error: "Request body is not valid JSON." });
    return;
  }
  console.error("Local agent request failed:", error);
  response.status(500).json({ ok: false, code: "INTERNAL_ERROR", error: "The local agent could not complete this request." });
});

export const agentReady = new Promise<void>((resolve, reject) => {
  const startupError = (error: Error) => reject(error);
  server.once("error", startupError);
  server.listen(PORT, BIND_HOST, () => {
    server.off("error", startupError);
    console.log(`Arduino Blocks Lab agent listening on http://${BIND_HOST}:${PORT}`);
    console.log("Security: loopback-only, exact-origin allowlist, ephemeral sessions, and one-time upload confirmation are enabled.");
    resolve();
  });
});

let stopPromise: Promise<void> | undefined;

export function stopAgent() {
  if (stopPromise) return stopPromise;
  stopPromise = new Promise<void>((resolve) => {
    for (const monitor of monitors.values()) monitor.process.kill();
    monitors.clear();
    for (const socket of sockets) socket.terminate();
    sockets.clear();
    wss.close();

    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return stopPromise;
}
