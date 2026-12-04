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
const agentPort = Number(process.env.ABL_DESKTOP_AGENT_PORT ?? DEFAULT_AGENT_PORT);
const smokeRunId = smokeTest
  ? validateSmokeRunId(process.env.ABL_DESKTOP_SMOKE_RUN_ID)
  : undefined;
if (smokeTest && process.env.ABL_DESKTOP_SMOKE_PROFILE) {
  app.setPath("userData", process.env.ABL_DESKTOP_SMOKE_PROFILE);
}
let localAgent;
let stoppingOwnedAgent = false;

if (!Number.isInteger(agentPort) || agentPort < 1024 || agentPort > 65535) {
  throw new Error("ABL_DESKTOP_AGENT_PORT must be an integer from 1024 to 65535.");
}
let desktopSecurityPolicy = createDesktopSecurityPolicy(agentPort, { helperEnabled: false });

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

async function refreshHardwareDiagnostics() {
  if (localAgent?.source === "failed" || !localAgent?.baseUrl) return localAgent?.diagnostics;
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

async function showHardwareDiagnostic(parentWindow) {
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
  return parentWindow && !parentWindow.isDestroyed()
    ? dialog.showMessageBox(parentWindow, options)
    : dialog.showMessageBox(options);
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
      enabled: Boolean(desktopSecurityPolicy.agentHttpOrigin),
      click: () => {
        if (desktopSecurityPolicy.agentHttpOrigin) void shell.openExternal(`${desktopSecurityPolicy.agentHttpOrigin}/`);
      }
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
    port: agentPort,
    verifyCompiler: smokeTest
  });
  const diagnostics = localAgent.diagnostics;
  if (localAgent.source === "failed" || !diagnostics.agentReady) {
    const message = `Desktop local helper failed closed: ${diagnostics.agentError ?? "the versioned helper identity was not verified."}`;
    if (smokeTest) throw new Error(message);
    console.warn(message);
    return;
  }
  desktopSecurityPolicy = createDesktopSecurityPolicy(agentPort);
  console.log(
    `ABL_DESKTOP_AGENT_OK source=${localAgent.source} health=${diagnostics.agentReady ? "ready" : "blocked"} cli=${diagnostics.cliReady ? "ready" : "blocked"} compiler=${diagnostics.compilerReady ? "ready" : diagnostics.compilerDeferred ? "deferred" : "blocked"} port=${agentPort}`
  );
  if (smokeTest && localAgent.source !== "bundled") {
    throw new Error(`Packaged smoke expected the bundled helper on its isolated port, got ${localAgent.source}.`);
  }
  if (smokeTest && process.env.ABL_DESKTOP_SMOKE_REQUIRE_COMPILER === "1" && !diagnostics.compilerReady) {
    throw new Error(`Packaged helper could not complete compiler.describe: ${diagnostics.compilerError ?? diagnostics.cliError ?? diagnostics.agentError ?? "unknown error"}`);
  }
  if (smokeTest && process.env.ABL_DESKTOP_SMOKE_EXPECT_COMPILER_UNAVAILABLE === "1") {
    if (!diagnostics.cliReady || diagnostics.compilerReady || diagnostics.compilerErrorCode !== "COMPILER_UNAVAILABLE") {
      throw new Error("Packaged helper did not report the expected unavailable Uno compiler.");
    }
    console.log("ABL_DESKTOP_COMPILER_UNAVAILABLE_OK");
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
  await createMainWindow();
  installApplicationMenu();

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
