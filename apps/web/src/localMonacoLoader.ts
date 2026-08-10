type MonacoApi = typeof import("monaco-editor/esm/vs/editor/editor.api.js");

type LocalMonacoConfig = {
  monaco?: MonacoApi;
};

type CancelablePromise<T> = Promise<T> & {
  cancel(): void;
};

let monacoInstance: MonacoApi | null = null;

function cancellationError() {
  return Object.assign(new Error("Monaco initialization canceled"), { type: "cancelation" });
}

function makeCancelable<T>(operation: () => T): CancelablePromise<T> {
  let canceled = false;
  const promise = Promise.resolve().then(() => {
    if (canceled) throw cancellationError();
    return operation();
  }) as CancelablePromise<T>;

  promise.cancel = () => {
    canceled = true;
  };

  return promise;
}

const localMonacoLoader = {
  config(config: LocalMonacoConfig) {
    if (!config.monaco) {
      throw new Error("The bundled Monaco API must be configured before the editor can load.");
    }
    monacoInstance = config.monaco;
  },

  init() {
    return makeCancelable(() => {
      if (!monacoInstance) {
        throw new Error("The bundled Monaco API has not been configured.");
      }
      return monacoInstance;
    });
  },

  __getMonacoInstance() {
    return monacoInstance;
  }
};

export default localMonacoLoader;
