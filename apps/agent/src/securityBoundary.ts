import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_TTL_MS = 30 * 60 * 1000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

type RandomSource = (size: number) => Buffer;
type Clock = () => number;

export type AgentSession = {
  id: string;
  scope: string;
  client: string;
  createdAt: number;
  expiresAt: number;
};

export type IssuedAgentSession = AgentSession & {
  token: string;
};

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function opaqueToken(random: RandomSource, bytes: number) {
  return random(bytes).toString("base64url");
}

export class AgentSessionStore {
  private readonly sessions = new Map<string, AgentSession>();

  constructor(
    private readonly clock: Clock = Date.now,
    private readonly random: RandomSource = randomBytes,
    private readonly ttlMs = SESSION_TTL_MS,
    private readonly maxSessions = 32
  ) {}

  issue(scope: string, client: string): IssuedAgentSession {
    this.prune();
    while (this.sessions.size >= this.maxSessions) {
      const oldest = this.sessions.keys().next().value as string | undefined;
      if (!oldest) break;
      this.sessions.delete(oldest);
    }

    const token = opaqueToken(this.random, 32);
    const tokenDigest = digest(token);
    const now = this.clock();
    const session: AgentSession = {
      id: tokenDigest,
      scope,
      client,
      createdAt: now,
      expiresAt: now + this.ttlMs
    };
    this.sessions.set(tokenDigest, session);
    return { ...session, token };
  }

  authenticate(token: string | undefined, scope: string): AgentSession | undefined {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    this.prune();
    const session = this.sessions.get(digest(token));
    if (!session || session.scope !== scope || session.expiresAt <= this.clock()) return undefined;
    return session;
  }

  activeCount() {
    this.prune();
    return this.sessions.size;
  }

  private prune() {
    const now = this.clock();
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(key);
    }
  }
}

export function sessionTokenFromHeader(value: string | string[] | undefined) {
  if (typeof value !== "string") return undefined;
  const token = value.trim();
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

export function sessionTokenFromWebSocketProtocols(value: string | string[] | undefined) {
  if (typeof value !== "string") return undefined;
  const entry = value
    .split(",")
    .map((part) => part.trim())
    .find((part) => part.startsWith("abl-session."));
  return entry ? sessionTokenFromHeader(entry.slice("abl-session.".length)) : undefined;
}

export type ConfirmationSummary = {
  method: "sketch.upload" | "firmware.upload";
  sketchName: string;
  board: string;
  port: string;
  artifactHash?: string;
};

export type PendingConfirmation = {
  id: string;
  sessionId: string;
  actionDigest: string;
  reviewToken: string;
  summary: ConfirmationSummary;
  state: "pending" | "approved";
  createdAt: number;
  expiresAt: number;
};

export type ConfirmationCheck =
  | { authorized: true }
  | { authorized: false; confirmation: PendingConfirmation };

export function uploadActionDigest(input: {
  sessionId: string;
  port: string;
  fqbn: string;
  sketchName: string;
  code: string;
  libraries?: string[];
  installCore?: boolean;
}) {
  return digest(
    JSON.stringify({
      sessionId: input.sessionId,
      method: "sketch.upload",
      port: input.port,
      fqbn: input.fqbn,
      sketchName: input.sketchName,
      codeDigest: digest(input.code),
      libraries: input.libraries ?? [],
      installCore: input.installCore ?? true
    })
  );
}

export function firmwareUploadActionDigest(input: {
  sessionId: string;
  port: string;
  fqbn: string;
  requestId: string;
  artifactHash: string;
  manifestHash: string;
  sourceHash: string;
  toolchainProfile: string;
}) {
  return digest(
    JSON.stringify({
      sessionId: input.sessionId,
      method: "firmware.upload",
      port: input.port,
      fqbn: input.fqbn,
      requestId: input.requestId,
      artifactHash: input.artifactHash,
      manifestHash: input.manifestHash,
      sourceHash: input.sourceHash,
      toolchainProfile: input.toolchainProfile
    })
  );
}

export class UploadConfirmationStore {
  private readonly confirmations = new Map<string, PendingConfirmation>();
  private readonly confirmationIdByAction = new Map<string, string>();

  constructor(
    private readonly clock: Clock = Date.now,
    private readonly random: RandomSource = randomBytes,
    private readonly ttlMs = CONFIRMATION_TTL_MS,
    private readonly maxConfirmations = 32
  ) {}

  check(sessionId: string, actionDigest: string, summary: ConfirmationSummary): ConfirmationCheck {
    this.prune();
    const actionKey = `${sessionId}:${actionDigest}`;
    const existingId = this.confirmationIdByAction.get(actionKey);
    const existing = existingId ? this.confirmations.get(existingId) : undefined;
    if (existing?.state === "approved") {
      this.remove(existing);
      return { authorized: true };
    }
    if (existing) return { authorized: false, confirmation: existing };

    while (this.confirmations.size >= this.maxConfirmations) {
      const oldest = this.confirmations.values().next().value as PendingConfirmation | undefined;
      if (!oldest) break;
      this.remove(oldest);
    }

    const now = this.clock();
    const confirmation: PendingConfirmation = {
      id: opaqueToken(this.random, 18),
      sessionId,
      actionDigest,
      reviewToken: opaqueToken(this.random, 32),
      summary,
      state: "pending",
      createdAt: now,
      expiresAt: now + this.ttlMs
    };
    this.confirmations.set(confirmation.id, confirmation);
    this.confirmationIdByAction.set(actionKey, confirmation.id);
    return { authorized: false, confirmation };
  }

  get(id: string) {
    this.prune();
    return this.confirmations.get(id);
  }

  decide(id: string, decision: "approve" | "deny", reviewToken: string) {
    this.prune();
    const confirmation = this.confirmations.get(id);
    if (!confirmation) return undefined;
    const expectedToken = Buffer.from(confirmation.reviewToken);
    const suppliedToken = Buffer.from(reviewToken);
    if (expectedToken.length !== suppliedToken.length || !timingSafeEqual(expectedToken, suppliedToken)) return undefined;
    if (decision === "deny") {
      this.remove(confirmation);
      return { ...confirmation, state: "pending" as const, denied: true };
    }
    confirmation.state = "approved";
    return { ...confirmation, denied: false };
  }

  list() {
    this.prune();
    return [...this.confirmations.values()].map((confirmation) => ({ ...confirmation }));
  }

  private remove(confirmation: PendingConfirmation) {
    this.confirmations.delete(confirmation.id);
    this.confirmationIdByAction.delete(`${confirmation.sessionId}:${confirmation.actionDigest}`);
  }

  private prune() {
    const now = this.clock();
    for (const confirmation of this.confirmations.values()) {
      if (confirmation.expiresAt <= now) this.remove(confirmation);
    }
  }
}

type RateWindow = { startedAt: number; count: number };
export type RateLimitDecision = { allowed: boolean; remaining: number; retryAfterSeconds: number };

export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, RateWindow>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 256
  ) {
    if (!Number.isInteger(limit) || limit < 1 || windowMs < 1) throw new Error("Rate limits must be positive.");
  }

  check(key: string, now = Date.now()): RateLimitDecision {
    this.prune(now);
    let window = this.windows.get(key);
    if (!window || now - window.startedAt >= this.windowMs) {
      if (this.windows.size >= this.maxKeys) {
        const oldest = this.windows.keys().next().value as string | undefined;
        if (oldest) this.windows.delete(oldest);
      }
      window = { startedAt: now, count: 0 };
      this.windows.set(key, window);
    }

    if (window.count >= this.limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((window.startedAt + this.windowMs - now) / 1000))
      };
    }

    window.count += 1;
    return { allowed: true, remaining: this.limit - window.count, retryAfterSeconds: 0 };
  }

  private prune(now: number) {
    for (const [key, window] of this.windows) {
      if (now - window.startedAt >= this.windowMs) this.windows.delete(key);
    }
  }
}
