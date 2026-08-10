type ElementsRegistry = Pick<CustomElementRegistry, "get" | "whenDefined">;

type RegisterWokwiElementsOptions = {
  registry?: ElementsRegistry;
  load?: () => Promise<unknown>;
};

let registration: Promise<boolean> | undefined;

/** Registers locally bundled presentation components without requiring a CDN. */
export function registerWokwiElements(options: RegisterWokwiElementsOptions = {}) {
  const registry = options.registry ?? globalThis.customElements;
  if (!registry) return Promise.resolve(false);
  if (registry.get("wokwi-led")) return Promise.resolve(true);

  if (!registration || options.load) {
    const load = options.load ?? (() => import("@wokwi/elements"));
    registration = load()
      .then(async () => {
        await registry.whenDefined("wokwi-led");
        return Boolean(registry.get("wokwi-led"));
      })
      .catch(() => false);
  }

  return registration;
}
