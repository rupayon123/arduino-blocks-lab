// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Environment } from "monaco-editor/esm/vs/editor/editor.api";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const localMonacoMocks = vi.hoisted(() => ({
  configure: vi.fn(),
  editorWorkers: [] as object[]
}));

vi.mock("@monaco-editor/react", () => ({
  default: () => null,
  loader: { config: localMonacoMocks.configure }
}));

vi.mock("monaco-editor/esm/vs/editor/editor.api.js", () => ({
  editor: { create: vi.fn() },
  languages: { register: vi.fn() }
}));

vi.mock("monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js", () => ({}));
vi.mock("monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js", () => ({}));
vi.mock("monaco-editor/esm/vs/basic-languages/python/python.contribution.js", () => ({}));

vi.mock("monaco-editor/esm/vs/editor/editor.worker?worker", () => ({
  default: class LocalEditorWorker {
    constructor() {
      localMonacoMocks.editorWorkers.push(this);
    }
  }
}));

type MonacoGlobal = typeof globalThis & { MonacoEnvironment?: Environment };

const monacoGlobal = globalThis as MonacoGlobal;
const originalMonacoEnvironment = monacoGlobal.MonacoEnvironment;

describe("local Monaco editor", () => {
  beforeAll(async () => {
    await import("./LocalCodeEditor");
  });

  afterAll(() => {
    monacoGlobal.MonacoEnvironment = originalMonacoEnvironment;
  });

  it("configures the React loader with the bundled Monaco API before the editor renders", () => {
    expect(localMonacoMocks.configure).toHaveBeenCalledTimes(1);
    expect(localMonacoMocks.configure).toHaveBeenCalledWith({
      monaco: expect.objectContaining({
        editor: expect.any(Object),
        languages: expect.any(Object)
      })
    });
  });

  it("creates only locally bundled Vite workers for the languages used by the code preview", () => {
    const getWorker = monacoGlobal.MonacoEnvironment?.getWorker;

    expect(getWorker).toBeTypeOf("function");
    getWorker?.("workerMain.js", "editorWorkerService");
    getWorker?.("workerMain.js", "javascript");

    expect(localMonacoMocks.editorWorkers).toHaveLength(2);
    expect(monacoGlobal.MonacoEnvironment?.getWorkerUrl).toBeUndefined();
  });

  it("keeps Monaco lazy and contains no configured remote Monaco URL", () => {
    const appSource = readFileSync(resolve(process.cwd(), "apps/web/src/App.tsx"), "utf8");
    const editorSource = readFileSync(resolve(process.cwd(), "apps/web/src/LocalCodeEditor.tsx"), "utf8");
    const loaderSource = readFileSync(resolve(process.cwd(), "apps/web/src/localMonacoLoader.ts"), "utf8");
    const viteSource = readFileSync(resolve(process.cwd(), "apps/web/vite.config.ts"), "utf8");

    expect(appSource).toContain('lazy(() => import("./LocalCodeEditor"))');
    expect(appSource).not.toContain('lazy(() => import("@monaco-editor/react"))');
    expect(editorSource).toContain('from "monaco-editor/esm/vs/editor/editor.api.js"');
    expect(editorSource).toContain('editor.worker?worker"');
    expect(viteSource).toContain("/^@monaco-editor\\/loader$/");
    expect(viteSource).toContain('r("./src/localMonacoLoader.ts")');
    expect(`${editorSource}\n${loaderSource}`).not.toMatch(/https?:\/\//u);
    expect(`${editorSource}\n${loaderSource}`).not.toMatch(/cdn|jsdelivr/u);
  });
});
