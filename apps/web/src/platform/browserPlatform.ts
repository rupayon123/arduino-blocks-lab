import type {
  AppLifecycleGateway,
  AppLifecycleState,
  AppPlatform,
  ClipboardGateway,
  FileGateway,
  NavigationGateway,
  SavedFile,
  StorageGateway
} from "./contracts";

interface BrowserPlatformEnvironment {
  window: Window;
  document: Document;
  navigator: Navigator;
  url: typeof URL;
}

class BrowserStorageGateway implements StorageGateway {
  constructor(private readonly storage: Storage) {}

  async getItem(key: string) {
    return this.storage.getItem(key);
  }

  async setItem(key: string, value: string) {
    this.storage.setItem(key, value);
  }

  async removeItem(key: string) {
    this.storage.removeItem(key);
  }
}

class BrowserFileGateway implements FileGateway {
  constructor(
    private readonly windowRef: Window,
    private readonly documentRef: Document,
    private readonly urlRef: typeof URL
  ) {}

  async save(file: SavedFile) {
    const blob = file.contents instanceof Blob ? file.contents : new Blob([file.contents], { type: file.mimeType });
    const url = this.urlRef.createObjectURL(blob);
    const link = this.documentRef.createElement("a");
    link.href = url;
    link.download = file.filename;
    link.style.display = "none";
    this.documentRef.body.append(link);
    link.click();
    link.remove();
    this.windowRef.setTimeout(() => this.urlRef.revokeObjectURL(url), 1000);
  }

  async readText(file: Blob) {
    return file.text();
  }
}

class BrowserClipboardGateway implements ClipboardGateway {
  constructor(private readonly clipboard: Clipboard | undefined) {}

  async writeText(value: string) {
    if (!this.clipboard) {
      throw new Error("Clipboard API is unavailable in this browser context.");
    }
    await this.clipboard.writeText(value);
  }
}

class BrowserNavigationGateway implements NavigationGateway {
  constructor(private readonly windowRef: Window) {}

  currentUrl() {
    return this.windowRef.location.href;
  }

  currentHash() {
    return this.windowRef.location.hash;
  }

  replace(url: string) {
    this.windowRef.history.replaceState(null, "", url);
  }

  reload() {
    this.windowRef.location.reload();
  }

  onHashChange(listener: () => void) {
    this.windowRef.addEventListener("hashchange", listener);
    return () => this.windowRef.removeEventListener("hashchange", listener);
  }
}

class BrowserLifecycleGateway implements AppLifecycleGateway {
  constructor(private readonly documentRef: Document) {}

  currentState(): AppLifecycleState {
    return this.documentRef.visibilityState === "hidden" ? "background" : "active";
  }

  onChange(listener: (state: AppLifecycleState) => void) {
    const handleChange = () => listener(this.currentState());
    this.documentRef.addEventListener("visibilitychange", handleChange);
    return () => this.documentRef.removeEventListener("visibilitychange", handleChange);
  }
}

export function createBrowserPlatform(environment: BrowserPlatformEnvironment): AppPlatform {
  return {
    storage: new BrowserStorageGateway(environment.window.localStorage),
    files: new BrowserFileGateway(environment.window, environment.document, environment.url),
    clipboard: new BrowserClipboardGateway(environment.navigator.clipboard),
    navigation: new BrowserNavigationGateway(environment.window),
    lifecycle: new BrowserLifecycleGateway(environment.document)
  };
}

let platform: AppPlatform | undefined;

export function browserPlatform() {
  if (!platform) {
    platform = createBrowserPlatform({ window, document, navigator, url: URL });
  }
  return platform;
}
