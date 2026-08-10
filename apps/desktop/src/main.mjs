import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, Menu, net, protocol, session, shell } from "electron";
import {
  DEFAULT_AGENT_PORT,
  collectAgentDiagnostics,
  describeHardwareReadiness,
  startLocalAgent
} from "./agentLifecycle.mjs";
import {
  APP_HOST,
  APP_SCHEME,
  createBrowserWindowOptions,
  createDesktopSecurityPolicy,
  resolveRendererRequest
} from "./securityPolicy.mjs";
import {
  createRendererAgentProbeScript,
  validateRendererAgentProbe
} from "./rendererAgentProbe.mjs";
import {
  completeOwnedSmokeShutdown,
  validateSmokeRunId
} from "./smokeProtocol.mjs";

const smokeTest = process.env.ABL_DESKTOP_SMOKE_TEST === "1";
const rendererRoot = path.join(app.getAppPath(), "renderer");
const diagnosticMarkerVersion = 1;
const agentPort = Number(process.env.ABL_DESKTOP_AGENT_PORT ?? DEFAULT_AGENT_PORT);
const smokeRunId = smokeTest
  ? validateSmokeRunId(process.env.ABL_DESKTOP_SMOKE_RUN_ID)
  : undefined;
let localAgent;
let stoppingOwnedAgent = false;

if (!Number.isInteger(agentPort) || agentPort < 1024 || agentPort > 65535) {
  throw new Error("ABL_DESKTOP_AGENT_PORT must be an integer from 1024 to 65535.");
}
const desktopSecurityPolicy = createDesktopSecurityPolicy(agentPort);

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      codeCache: true
    }
  }
]);
app.enableSandbox();

function deniedResponse(message, status = 400) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      ...desktopSecurityPolicy.securityHeaders
    }
  });
}

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(desktopSecurityPolicy.securityHeaders)) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function servePackagedRenderer(request) {
  let filePath;
  try {
    filePath = resolveRendererRequest(rendererRoot, request.url);
  } catch (error) {
    return deniedResponse(error instanceof Error ? error.message : "Invalid renderer request.");
  }

  try {
    return withSecurityHeaders(await net.fetch(pathToFileURL(filePath).toString()));
  } catch {
    return deniedResponse("Packaged renderer asset was not found.", 404);
  }
}

function installWebContentsGuards(contents) {
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (desktopSecurityPolicy.isAllowedExternalNavigation(url)) {
      void shell.openExternal(url).catch((error) => {
        console.error("Arduino Blocks Lab could not open an approved external link.", error);
      });
    }
    return { action: "deny" };
  });
}

function installSessionGuards() {
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (details, callback) => {
      callback({ cancel: !desktopSecurityPolicy.isAllowedRendererRequest(details.url, details.resourceType) });
    }
  );
}

async function createMainWindow() {
  const mainWindow = new BrowserWindow(createBrowserWindowOptions({ show: !smokeTest }));
  await mainWindow.loadURL(desktopSecurityPolicy.appEntryUrl);

  if (smokeTest) {
    const rendered = validateRendererAgentProbe(
      await mainWindow.webContents.executeJavaScript(
        createRendererAgentProbeScript({ agentPort }),
        true
      ),
      { agentPort, appEntryUrl: desktopSecurityPolicy.appEntryUrl }
    );
    console.log(`ABL_DESKTOP_SMOKE_OK ${rendered.title} ${rendered.url} root-text=${rendered.rootTextLength}`);
    console.log(
      `ABL_DESKTOP_GENERATED_CODE_OK language=${rendered.generatedCode.activeLanguage.replaceAll(" ", "-")} editor=${rendered.generatedCode.editorWidth}x${rendered.generatedCode.editorHeight} worker-factory=local-configured remote-executable=${rendered.generatedCode.remoteExecutableUrls.length}`
    );
    console.log(
      `ABL_DESKTOP_RENDERER_AGENT_OK port=${agentPort} identity=${rendered.health.identity} contract=${rendered.health.healthContractVersion} rpc=${rendered.rpc.method}`
    );

    stoppingOwnedAgent = true;
    await completeOwnedSmokeShutdown({
      localAgent,
      mainWindow,
      runId: smokeRunId,
      port: agentPort
    });
    app.exit(0);
  }
  return mainWindow;
}

function diagnosticMarkerPath() {
  return path.join(app.getPath("userData"), "hardware-diagnostics-v1.json");
}

async function needsFirstRunDiagnostic() {
  try {
    const marker = JSON.parse(await readFile(diagnosticMarkerPath(), "utf8"));
    return marker.version !== diagnosticMarkerVersion;
  } catch {
    return true;
  }
}

async function rememberFirstRunDiagnostic() {
  await mkdir(app.getPath("userData"), { recursive: true });
  await writeFile(
    diagnosticMarkerPath(),
    `${JSON.stringify({ version: diagnosticMarkerVersion })}\n`,
    { encoding: "utf8", mode: 0o600 }
  );
}

async function refreshHardwareDiagnostics() {
  if (!localAgent?.baseUrl) return localAgent?.diagnostics;
  localAgent.diagnostics = await collectAgentDiagnostics({
    baseUrl: localAgent.baseUrl,
    expectedPort: agentPort,
    expectedCliPath: app.isPackaged
      ? path.join(process.resourcesPath, "arduino-toolchain", "bin", "arduino-cli")
      : undefined,
    exactBundledCli: app.isPackaged
  });
  return localAgent.diagnostics;
}

async function showHardwareDiagnostic(parentWindow, { firstRun = false } = {}) {
  const diagnostics = await refreshHardwareDiagnostics();
  const presentation = describeHardwareReadiness(diagnostics);
  const options = {
    type: presentation.kind === "ready" ? "info" : "warning",
    title: presentation.title,
    message: presentation.message,
    detail: presentation.detail,
    buttons: ["Continue"],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  };
  const result = parentWindow && !parentWindow.isDestroyed()
    ? await dialog.showMessageBox(parentWindow, options)
    : await dialog.showMessageBox(options);
  if (firstRun) await rememberFirstRunDiagnostic();
  return result;
}

function diagnosticParentWindow() {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
}

function installApplicationMenu() {
  const hardwareItems = [
    {
      label: "Hardware Setup Status…",
      accelerator: "CommandOrControl+Shift+H",
      click: () => void showHardwareDiagnostic(diagnosticParentWindow())
    },
    {
      label: "Open Local Helper Status",
      enabled: Boolean(localAgent?.baseUrl),
      click: () => void shell.openExternal(`${localAgent.baseUrl}/`)
    }
  ];
  const template = process.platform === "darwin"
    ? [
        {
          label: app.name,
          submenu: [...hardwareItems, { type: "separator" }, { role: "quit" }]
        },
        { role: "editMenu" },
        { role: "viewMenu" },
        { role: "windowMenu" }
      ]
    : [
        { label: "Hardware", submenu: hardwareItems },
        { role: "editMenu" },
        { role: "viewMenu" },
        { role: "windowMenu" }
      ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function initializeLocalAgent() {
  localAgent = await startLocalAgent({
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
    port: agentPort
  });
  const diagnostics = localAgent.diagnostics;
  if (localAgent.source === "failed" || !diagnostics.agentReady) {
    throw new Error(
      `Desktop local helper failed closed: ${diagnostics.agentError ?? "the versioned helper identity was not verified."}`
    );
  }
  console.log(
    `ABL_DESKTOP_AGENT_OK source=${localAgent.source} health=${diagnostics.agentReady ? "ready" : "blocked"} cli=${diagnostics.cliReady ? "ready" : "blocked"} compiler=${diagnostics.compilerReady ? "ready" : "blocked"} port=${agentPort}`
  );
  if (smokeTest && localAgent.source !== "bundled") {
    throw new Error(`Packaged smoke expected the bundled helper on its isolated port, got ${localAgent.source}.`);
  }
  if (smokeTest && process.env.ABL_DESKTOP_SMOKE_REQUIRE_COMPILER === "1" && !diagnostics.compilerReady) {
    throw new Error(`Packaged helper could not complete compiler.describe: ${diagnostics.compilerError ?? diagnostics.cliError ?? diagnostics.agentError ?? "unknown error"}`);
  }
}

app.on("web-contents-created", (_event, contents) => installWebContentsGuards(contents));

app.whenReady().then(async () => {
  await initializeLocalAgent();
  installSessionGuards();
  await protocol.handle(APP_SCHEME, (request) => {
    const parsed = new URL(request.url);
    if (parsed.hostname !== APP_HOST) return deniedResponse("Unknown desktop application host.", 403);
    return servePackagedRenderer(request);
  });
  const mainWindow = await createMainWindow();
  installApplicationMenu();
  if (!smokeTest && await needsFirstRunDiagnostic()) {
    await showHardwareDiagnostic(mainWindow, { firstRun: true });
  }

  app.on("activate", () => {
    if (!smokeTest && BrowserWindow.getAllWindows().length === 0) void createMainWindow();
  });
}).catch(async (error) => {
  console.error("Arduino Blocks Lab desktop failed to start.", error);
  if (localAgent?.owned && !stoppingOwnedAgent) {
    stoppingOwnedAgent = true;
    await localAgent.stop().catch((stopError) => {
      console.error("Arduino Blocks Lab desktop could not close its owned local helper after startup failure.", stopError);
    });
  }
  app.exit(1);
});

app.on("window-all-closed", () => {
  if (smokeTest) return;
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (!localAgent?.owned || stoppingOwnedAgent) return;
  event.preventDefault();
  stoppingOwnedAgent = true;
  void localAgent.stop().catch((error) => {
    console.error("Arduino Blocks Lab desktop could not close its owned local helper cleanly.", error);
  }).finally(() => app.quit());
});
