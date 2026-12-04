import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import AppErrorBoundary from "./AppErrorBoundary";
import { browserPlatform } from "./platform/browserPlatform";
import { loadAppPreferences } from "./platform/appPreferences";
import { OrderedProjectStore, StorageProjectStore } from "./platform/projectStore";
import { registerWokwiElements } from "./wokwiElements";
import { registerInstallableWebApp } from "./pwa";
import "./styles.css";
import "./workshop.css";

const platform = browserPlatform();
const storageProjectStore = new StorageProjectStore(platform.storage);
const projectStore = new OrderedProjectStore(storageProjectStore);
const root = createRoot(document.getElementById("root")!);

root.render(<main className="app-bootstrap-shell" role="status">Opening Arduino Blocks Lab…</main>);

async function bootstrap() {
  let initialStoredProject;
  let projectWarnings: string[] = [];
  let initialAutosaveBlocked = false;
  const [preferences, circuitVisualsReady, projectLoad] = await Promise.all([
    loadAppPreferences(platform.storage),
    registerWokwiElements(),
    storageProjectStore.loadResult().then(
      (loadResult) => ({ loadResult }),
      (error: unknown) => ({ error })
    )
  ]);

  if ("loadResult" in projectLoad) {
    const { loadResult } = projectLoad;
    initialStoredProject = loadResult.project;
    initialAutosaveBlocked = loadResult.status === "unsupported-version";
    projectWarnings = [
      ...loadResult.warnings,
      ...(loadResult.recoverySaved ? ["A damaged saved project was preserved in recovery storage before a safe project opened."] : []),
      ...(loadResult.hadStoredValue && loadResult.error ? [loadResult.error] : [])
    ];
  } else {
    const { error } = projectLoad;
    console.error("Could not load the saved Arduino Blocks Lab project.", error);
    projectWarnings = [`Saved project could not be loaded: ${error instanceof Error ? error.message : String(error)}`];
  }

  root.render(
    <React.StrictMode>
      <AppErrorBoundary onReload={() => platform.navigation.reload()}>
        <App
          platform={platform}
          projectStore={projectStore}
          initialStoredProject={initialStoredProject}
          initialExtensionPacks={preferences.extensionPacks}
          initialMissionProgress={preferences.missionProgress}
          initialThemePreference={preferences.themePreference}
          bootstrapWarnings={[
            ...preferences.warnings,
            ...projectWarnings,
            ...(circuitVisualsReady ? [] : ["Realistic circuit visuals are unavailable; Circuit Lab will use accessible fallback cards."])
          ]}
          initialAutosaveBlocked={initialAutosaveBlocked}
        />
      </AppErrorBoundary>
    </React.StrictMode>
  );

  void registerInstallableWebApp().catch((error) => {
    console.warn("Installable web app support could not be registered.", error);
  });
}

void bootstrap();
