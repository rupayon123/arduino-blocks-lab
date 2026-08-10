export type SavedFileContents = string | Blob;

export interface SavedFile {
  filename: string;
  contents: SavedFileContents;
  mimeType: string;
}

export interface StorageGateway {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface FileGateway {
  save(file: SavedFile): Promise<void>;
  readText(file: Blob): Promise<string>;
}

export interface ClipboardGateway {
  writeText(value: string): Promise<void>;
}

export interface NavigationGateway {
  currentUrl(): string;
  currentHash(): string;
  replace(url: string): void;
  reload(): void;
  onHashChange(listener: () => void): () => void;
}

export type AppLifecycleState = "active" | "background";

export interface AppLifecycleGateway {
  currentState(): AppLifecycleState;
  onChange(listener: (state: AppLifecycleState) => void): () => void;
}

export interface AppPlatform {
  storage: StorageGateway;
  files: FileGateway;
  clipboard: ClipboardGateway;
  navigation: NavigationGateway;
  lifecycle: AppLifecycleGateway;
}
