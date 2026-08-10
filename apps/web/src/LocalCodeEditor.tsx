import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import type { Environment } from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/basic-languages/cpp/cpp.contribution.js";
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js";
import "monaco-editor/esm/vs/basic-languages/python/python.contribution.js";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";

type MonacoGlobal = typeof globalThis & { MonacoEnvironment?: Environment };

const monacoGlobal = globalThis as MonacoGlobal;

monacoGlobal.MonacoEnvironment = {
  ...monacoGlobal.MonacoEnvironment,
  getWorker() {
    return new EditorWorker();
  },
  getWorkerUrl: undefined
};

loader.config({ monaco });

export default Editor;
