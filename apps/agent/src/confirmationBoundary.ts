export type ConfirmationRequestHeaders = {
  origin?: string;
  host?: string;
  secFetchSite?: string;
};

const CONFIRMATION_PATH_PATTERN = /^\/confirm\/[A-Za-z0-9_-]{24}$/u;

export function isUploadConfirmationPath(pathname: string) {
  return CONFIRMATION_PATH_PATTERN.test(pathname);
}

export function isLocalConfirmationPost(headers: ConfirmationRequestHeaders, agentPort: number) {
  if (!Number.isInteger(agentPort) || agentPort < 1024 || agentPort > 65535) return false;
  if (!headers.origin || !headers.host) return false;
  if (headers.secFetchSite !== undefined && headers.secFetchSite !== "same-origin") return false;

  let origin: URL;
  try {
    origin = new URL(headers.origin);
  } catch {
    return false;
  }
  if (headers.origin !== origin.origin || origin.protocol !== "http:" || origin.port !== String(agentPort)) return false;
  if (origin.hostname !== "127.0.0.1" && origin.hostname !== "localhost") return false;
  return headers.host.toLocaleLowerCase() === origin.host.toLocaleLowerCase();
}
