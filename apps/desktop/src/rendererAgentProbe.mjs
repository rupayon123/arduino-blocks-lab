import { validateAgentHealthPayload } from "./agentLifecycle.mjs";

function assertAgentPort(agentPort) {
  if (!Number.isInteger(agentPort) || agentPort < 1024 || agentPort > 65535) {
    throw new Error("Renderer helper port must be an integer from 1024 to 65535.");
  }
}

export function createRendererAgentProbeScript({ agentPort }) {
  assertAgentPort(agentPort);
  const baseUrl = `http://127.0.0.1:${agentPort}`;
  const healthUrl = JSON.stringify(`${baseUrl}/health`);
  const sessionUrl = JSON.stringify(`${baseUrl}/session`);
  const rpcUrl = JSON.stringify(`${baseUrl}/rpc`);

  return `
    (async () => {
      try {
      const waitFor = (label, inspect, timeoutMs = 15000) => new Promise((resolve, reject) => {
        const startedAt = Date.now();
        const poll = () => {
          let value;
          try {
            value = inspect();
          } catch (error) {
            reject(error);
            return;
          }
          if (value) {
            resolve(value);
            return;
          }
          if (Date.now() - startedAt >= timeoutMs) {
            reject(new Error(label + " did not become ready within " + timeoutMs + "ms."));
            return;
          }
          setTimeout(poll, 50);
        };
        poll();
      });

      const normalizedText = (value) => (value ?? "").replace(/\\s+/gu, " ").trim();
      const buttonByText = (label) => Array.from(document.querySelectorAll("button"))
        .find((button) => normalizedText(button.textContent) === label);

      const waitForWorkbench = () => waitFor("The packaged React workbench", () => {
        const root = document.querySelector("#root");
        const text = root?.textContent?.trim() ?? "";
        return root && root.childElementCount > 0 && text.length >= 40 ? text.length : undefined;
      }, 10000);

      const inspectGeneratedCode = async () => {
          const startButton = buttonByText("Start with Blink") ?? buttonByText("Start another project");
          if (startButton) {
            const opensProjectChooser = normalizedText(startButton.textContent) === "Start another project";
            startButton.click();
            if (opensProjectChooser) {
              const blinkStarter = await waitFor(
                "The Blink starter action",
                () => document.querySelector('button[aria-label="Use Blink starter"]')
              );
              blinkStarter.click();
            }
            await waitFor("The beginner workspace", () => buttonByText("Generated code"));
          }

          const generatedCodeButton = await waitFor(
            "The Generated code action",
            () => buttonByText("Generated code")
          );
          generatedCodeButton.click();

          const editor = await waitFor("The local Monaco generated-code editor", () => {
            const editorElement = document.querySelector(".code-panel .monaco-editor");
            const viewLines = editorElement?.querySelector(".view-lines");
            if (!(editorElement instanceof HTMLElement) || !(viewLines instanceof HTMLElement)) return undefined;
            const rect = editorElement.getBoundingClientRect();
            const codeText = normalizedText(viewLines.innerText || viewLines.textContent);
            const compactCode = codeText.replace(/\\s+/gu, "");
            if (
              rect.width <= 0 ||
              rect.height <= 0 ||
              !compactCode.includes("voidsetup()") ||
              !compactCode.includes("voidloop()") ||
              (
                !compactCode.includes("pinMode(13,OUTPUT)") &&
                !compactCode.includes("digitalWrite(13,HIGH)")
              )
            ) return undefined;
            return {
              editorWidth: Math.round(rect.width),
              editorHeight: Math.round(rect.height),
              codeText
            };
          });

          const activeLanguage = normalizedText(
            document.querySelector(".code-view-tabs button.active")?.textContent
          );
          const monacoEnvironment = globalThis.MonacoEnvironment;
          if (typeof monacoEnvironment?.getWorker !== "function") {
            throw new Error("The local Monaco worker factory was not configured.");
          }

          const resourceEntries = performance.getEntriesByType("resource").map((entry) => ({
            name: String(entry.name),
            initiatorType: String(entry.initiatorType ?? "")
          }));
          const remoteExecutableUrls = Array.from(new Set(resourceEntries
            .filter((entry) => {
              if (!/^https?:/u.test(entry.name)) return false;
              if (["script", "link", "worker"].includes(entry.initiatorType)) return true;
              try {
                return /\\.(?:css|js|mjs|wasm)$/u.test(new URL(entry.name).pathname);
              } catch {
                return true;
              }
            })
            .map((entry) => entry.name)));

          return {
            activeLanguage,
            ...editor,
            workerFactoryConfigured: true,
            remoteExecutableUrls
          };
      };

      const readJson = async (response, label) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(label + " returned HTTP " + response.status + ".");
        return payload;
      };

      const rootTextLength = await waitForWorkbench();
      const entryUrl = location.href;
      const generatedCode = await inspectGeneratedCode();
      const health = await readJson(await fetch(${healthUrl}), "Renderer helper health request");
      const session = await readJson(await fetch(${sessionUrl}, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client: "desktop-renderer-smoke" })
      }), "Renderer helper session request");
      const token = session?.data?.token;
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        throw new Error("Renderer helper session did not return a valid token.");
      }
      const rpc = await readJson(await fetch(${rpcUrl}, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-ABL-Session": token
        },
        body: JSON.stringify({ method: "agent.health", params: {} })
      }), "Renderer helper RPC request");

      return {
        title: document.title,
        url: entryUrl,
        workspaceUrl: location.href,
        rootTextLength,
        generatedCode,
        health,
        rpc
      };
      } catch (error) {
        return {
          probeError: {
            name: error instanceof Error ? error.name : "Error",
            message: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
            diagnostics: {
              url: location.href,
              buttonTexts: Array.from(document.querySelectorAll("button"))
                .map((button) => (button.textContent ?? "").replace(/\\s+/gu, " ").trim())
                .filter(Boolean),
              rootText: (document.querySelector("#root")?.textContent ?? "")
                .replace(/\\s+/gu, " ")
                .trim()
                .slice(0, 1000)
            }
          }
        };
      }
    })()
  `;
}

export function validateRendererAgentProbe(result, { agentPort, appEntryUrl }) {
  assertAgentPort(agentPort);
  const fail = (detail) => {
    throw new Error(`Renderer helper verification failed: ${detail}`);
  };

  if (!result || typeof result !== "object" || Array.isArray(result)) fail("probe result is not an object.");
  if (result.probeError) {
    const name = typeof result.probeError.name === "string" ? result.probeError.name : "Error";
    const message = typeof result.probeError.message === "string" ? result.probeError.message : "unknown renderer error";
    const diagnostics = result.probeError.diagnostics && typeof result.probeError.diagnostics === "object"
      ? ` Diagnostics: ${JSON.stringify(result.probeError.diagnostics)}`
      : "";
    fail(`packaged renderer probe threw ${name}: ${message}.${diagnostics}`);
  }
  if (result.title !== "Arduino Blocks Lab") fail("packaged page title does not match.");
  if (result.url !== appEntryUrl) fail("packaged page URL does not match the configured runtime port.");
  const expectedWorkspaceUrl = new URL(appEntryUrl);
  expectedWorkspaceUrl.hash = "workspace";
  if (result.workspaceUrl !== expectedWorkspaceUrl.toString()) {
    fail("packaged beginner flow did not enter the exact workspace URL.");
  }
  if (!Number.isInteger(result.rootTextLength) || result.rootTextLength < 40) fail("workbench did not render.");

  const generatedCode = result.generatedCode;
  if (!generatedCode || typeof generatedCode !== "object" || Array.isArray(generatedCode)) {
    fail("generated-code proof is missing.");
  }
  if (generatedCode.activeLanguage !== "Arduino C++") {
    fail("generated-code view did not select Arduino C++.");
  }
  if (
    !Number.isInteger(generatedCode.editorWidth) ||
    generatedCode.editorWidth <= 0 ||
    !Number.isInteger(generatedCode.editorHeight) ||
    generatedCode.editorHeight <= 0
  ) {
    fail("generated-code editor dimensions are not positive integers.");
  }
  if (typeof generatedCode.codeText !== "string") fail("generated-code editor text is missing.");
  const compactCode = generatedCode.codeText.replace(/\s+/gu, "");
  if (
    !compactCode.includes("voidsetup()") ||
    !compactCode.includes("voidloop()") ||
    (!compactCode.includes("pinMode(13,OUTPUT)") && !compactCode.includes("digitalWrite(13,HIGH)"))
  ) {
    fail("generated-code editor did not render the Blink setup, loop, and pin behavior.");
  }
  if (
    generatedCode.workerFactoryConfigured !== true
  ) {
    fail("local Monaco worker factory proof is missing.");
  }
  if (!Array.isArray(generatedCode.remoteExecutableUrls)) fail("remote executable request proof is missing.");
  if (generatedCode.remoteExecutableUrls.length > 0) {
    fail(`generated-code view requested remote executable resources: ${generatedCode.remoteExecutableUrls.join(", ")}`);
  }

  try {
    validateAgentHealthPayload(result.health, agentPort);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  if (result.rpc?.ok !== true || result.rpc?.method !== "agent.health") {
    fail("agent.health RPC did not return a successful method response.");
  }
  try {
    validateAgentHealthPayload(result.rpc.data, agentPort);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }

  return result;
}
