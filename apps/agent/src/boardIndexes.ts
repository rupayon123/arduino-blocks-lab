export function normalizePackageIndexUrls(input: unknown): string[] {
  const raw = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[\s,]+/) : [];
  if (raw.length > 64) throw new Error("At most 64 Boards Manager URLs can be configured.");
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const value of raw) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (trimmed.length > 2048) throw new Error("Boards Manager URLs are limited to 2048 characters.");
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`Invalid Boards Manager URL: ${trimmed}`);
    }
    if (parsed.protocol !== "https:") {
      throw new Error(`Unsupported Boards Manager URL protocol: ${parsed.protocol}`);
    }
    if (parsed.username || parsed.password || parsed.hash) {
      throw new Error("Boards Manager URLs cannot contain credentials or fragments.");
    }
    if (isLocalOrPrivateHostname(parsed.hostname)) {
      throw new Error(`Boards Manager URLs cannot target a local or private host: ${parsed.hostname}`);
    }
    const normalized = parsed.toString();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    urls.push(normalized);
  }

  return urls;
}

function isLocalOrPrivateHostname(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (normalized === "localhost" || normalized.endsWith(".localhost") || normalized.endsWith(".local")) return true;
  const isIpv6 = normalized.includes(":");
  if (
    isIpv6 &&
    (normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("::ffff:") ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      /^fe[89ab]/.test(normalized))
  ) {
    return true;
  }

  const octets = normalized.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const first = octets[0]!;
  const second = octets[1]!;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    first >= 224
  );
}

export function extractPackageIndexUrls(config: unknown): string[] {
  const root = config as {
    board_manager?: { additional_urls?: unknown };
    boardManager?: { additionalUrls?: unknown };
  };
  const candidates = root?.board_manager?.additional_urls ?? root?.boardManager?.additionalUrls;
  return normalizePackageIndexUrls(candidates);
}
