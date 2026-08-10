type ServiceWorkerGateway = Pick<ServiceWorkerContainer, "register">;

type RegisterInstallableWebAppOptions = {
  production?: boolean;
  protocol?: string;
  baseUrl?: string;
  serviceWorker?: ServiceWorkerGateway;
};

export function installableWebAppWorkerUrl(baseUrl: string) {
  const normalized = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${normalized}sw.js`;
}

export async function registerInstallableWebApp(options: RegisterInstallableWebAppOptions = {}) {
  const production = options.production ?? import.meta.env.PROD;
  const protocol = options.protocol ?? globalThis.location?.protocol ?? "";
  const serviceWorker = options.serviceWorker ?? globalThis.navigator?.serviceWorker;
  if (!production || (protocol !== "https:" && protocol !== "http:") || !serviceWorker) return false;

  await serviceWorker.register(installableWebAppWorkerUrl(options.baseUrl ?? import.meta.env.BASE_URL));
  return true;
}
