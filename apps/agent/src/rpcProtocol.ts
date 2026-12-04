import { z } from "zod";

export const MAX_RPC_BODY_BYTES = 600 * 1024;
export const MAX_SKETCH_BYTES = 512 * 1024;
export const MAX_SERIAL_WRITE_BYTES = 4 * 1024;
export const MAX_FIRMWARE_UPLOAD_HEX_BYTES = 256 * 1024;

export const rpcMethods = [
  "agent.health",
  "agent.status",
  "boards.list",
  "boards.detect",
  "boards.search",
  "indexes.list",
  "indexes.add",
  "indexes.update",
  "cores.install",
  "libraries.install",
  "compiler.describe",
  "compiler.compile",
  "firmware.upload",
  "sketch.compile",
  "sketch.upload",
  "serial.open",
  "serial.write",
  "serial.close"
] as const;

export type RpcMethod = (typeof rpcMethods)[number];
export type ValidatedRpcRequest = {
  method: RpcMethod;
  params: Record<string, unknown>;
};

export class RpcValidationError extends Error {
  readonly code: "INVALID_REQUEST" | "UNKNOWN_METHOD";
  readonly details?: string[];

  constructor(code: "INVALID_REQUEST" | "UNKNOWN_METHOD", message: string, details?: string[]) {
    super(message);
    this.name = "RpcValidationError";
    this.code = code;
    this.details = details;
  }
}

const paramsRecord = z.record(z.string(), z.unknown());
const envelopeSchema = z
  .object({
    method: z.string().trim().min(1).max(64),
    params: paramsRecord.optional()
  })
  .strict();

const noParamsSchema = z.object({}).strict();
const safeTextArgument = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} is too long.`)
    .refine((value) => !/^[\s-]/.test(value) && !/[\u0000-\u001f\u007f]/.test(value), `${label} contains unsafe characters.`);

const boardIdSchema = safeTextArgument("Board ID", 128);
const coreSchema = safeTextArgument("Core", 128).refine(
  (value) => /^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+$/.test(value),
  "Core must use the vendor:architecture format."
);
const fqbnSchema = safeTextArgument("FQBN", 256).refine((value) => {
  const [vendor, architecture, board, ...options] = value.split(":");
  if (!vendor || !architecture || !board) return false;
  return (
    [vendor, architecture, board].every((part) => /^[A-Za-z0-9_.-]+$/.test(part)) &&
    options.every((part) => /^[A-Za-z0-9_.=,-]+$/.test(part))
  );
}, "FQBN must use a safe vendor:architecture:board format.");
const portSchema = safeTextArgument("Board port", 256);
const librarySchema = safeTextArgument("Library name", 160);
const librariesSchema = z.array(librarySchema).max(32, "At most 32 libraries can be installed at once.");
const exactLibraryInstallSpecSchema = safeTextArgument("Library install spec", 240).refine(
  (value) => /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,159}@[0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?$/u.test(value),
  "Library installation requires an exact Name@version spec."
);
const exactLibraryInstallSpecsSchema = z
  .array(exactLibraryInstallSpecSchema)
  .max(32, "At most 32 libraries can be installed at once.")
  .superRefine((libraries, context) => {
    const names = new Set<string>();
    for (const [index, library] of libraries.entries()) {
      const name = library.slice(0, library.lastIndexOf("@")).toLocaleLowerCase();
      if (names.has(name)) {
        context.addIssue({ code: "custom", path: [index], message: "Each library may only be installed once." });
      }
      names.add(name);
    }
  });
const sketchNameSchema = safeTextArgument("Sketch name", 80).optional();
const codeSchema = z
  .string()
  .max(MAX_SKETCH_BYTES)
  .refine((value) => !value.includes("\0"), "Sketch source cannot contain null bytes.")
  .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_SKETCH_BYTES, `Sketches are limited to ${MAX_SKETCH_BYTES} bytes.`);
const serialDataSchema = z
  .string()
  .max(MAX_SERIAL_WRITE_BYTES)
  .refine((value) => Buffer.byteLength(value, "utf8") <= MAX_SERIAL_WRITE_BYTES, `Serial writes are limited to ${MAX_SERIAL_WRITE_BYTES} bytes.`);
const compileRequestIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/u, "Compile request IDs may only contain letters, numbers, underscores, and hyphens.");
const sourceHashSchema = z.string().regex(/^[a-f0-9]{64}$/u, "Source hash must be a lowercase SHA-256 value.");
const pinnedVersionSchema = z
  .string()
  .min(3)
  .max(80)
  .regex(/^[0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?$/u, "Library versions must be exact pins.");
const compilerLibrarySchema = z
  .object({
    name: safeTextArgument("Library name", 160).refine(
      (value) => /^[A-Za-z0-9][A-Za-z0-9 ._+()-]*$/u.test(value),
      "Compiler library names contain unsupported characters."
    ),
    version: pinnedVersionSchema
  })
  .strict();
const compilerLibrariesSchema = z
  .array(compilerLibrarySchema)
  .max(16, "At most 16 pinned compiler libraries are supported.")
  .superRefine((libraries, context) => {
    const names = new Set<string>();
    for (const [index, library] of libraries.entries()) {
      const normalized = library.name.toLocaleLowerCase();
      if (names.has(normalized)) {
        context.addIssue({ code: "custom", path: [index, "name"], message: "Each compiler library may only be listed once." });
      }
      names.add(normalized);
    }
  });
export const NATIVE_UNO_TOOLCHAIN_PROFILE = "arduino-cli-1.5.1/arduino-avr-1.8.8/native-avr-gcc-15.1.0-ctags-5.8-arduino11";
export const NATIVE_UNO_COMPILER_VERSION = "15.1.0";
export const STOCK_TOOLCHAIN_PROFILE_PATTERN =
  /^arduino-cli-([0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?)\/arduino-avr-([0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?)$/u;

const toolchainProfileSchema = z
  .string()
  .min(1)
  .max(160)
  .refine(
    (profile) => profile === NATIVE_UNO_TOOLCHAIN_PROFILE || STOCK_TOOLCHAIN_PROFILE_PATTERN.test(profile),
    "Toolchain profile must pin Arduino CLI, AVR core, and any native tool overrides."
  );

const compilerToolSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_.+-]+$/u, "Compiler identities contain unsupported characters.");
const diagnosticFileSchema = z
  .string()
  .min(1)
  .max(512)
  .refine(
    (value) =>
      !value.startsWith("/") &&
      !/^[A-Za-z]:[\\/]/u.test(value) &&
      !value.split(/[\\/]/u).includes("..") &&
      !/[\u0000-\u001f\u007f]/u.test(value),
    "Compiler diagnostic paths must be bounded project-relative paths."
  );
const compileDiagnosticSchema = z
  .object({
    severity: z.enum(["info", "warning", "error"]),
    message: z.string().trim().min(1).max(4096),
    code: z.string().trim().min(1).max(128).optional(),
    location: z
      .object({
        file: diagnosticFileSchema,
        line: z.number().int().min(1).max(10_000_000),
        column: z.number().int().min(1).max(1_000_000).optional()
      })
      .strict()
      .optional()
  })
  .strict();
const compilerLibraryVersionsSchema = z
  .record(
    z
      .string()
      .min(1)
      .max(160)
      .regex(/^[A-Za-z0-9][A-Za-z0-9 ._+()-]*$/u, "Compiler library names contain unsupported characters."),
    pinnedVersionSchema
  )
  .superRefine((versions, context) => {
    const names = Object.keys(versions);
    if (names.length > 16) {
      context.addIssue({ code: "custom", message: "At most 16 pinned compiler libraries are supported." });
    }
    const normalized = names.map((name) => name.toLocaleLowerCase());
    if (new Set(normalized).size !== normalized.length) {
      context.addIssue({ code: "custom", message: "Compiler library names must be unique." });
    }
  });

export const firmwareArtifactSchema = z
  .object({
    contractVersion: z.literal("1.0.0"),
    requestId: compileRequestIdSchema,
    format: z.literal("intel-hex"),
    intelHex: z
      .string()
      .max(MAX_FIRMWARE_UPLOAD_HEX_BYTES)
      .refine(
        (value) => Buffer.byteLength(value, "utf8") <= MAX_FIRMWARE_UPLOAD_HEX_BYTES,
        `Firmware artifacts are limited to ${MAX_FIRMWARE_UPLOAD_HEX_BYTES} bytes.`
      )
      .refine((value) => value.endsWith("\n") && !value.includes("\r"), "Firmware Intel HEX must use normalized LF records."),
    diagnostics: z.array(compileDiagnosticSchema).max(64),
    manifest: z
      .object({
        sourceHash: sourceHashSchema,
        fqbn: fqbnSchema,
        toolchainProfile: toolchainProfileSchema,
        compiler: compilerToolSchema,
        compilerVersion: pinnedVersionSchema,
        core: coreSchema,
        coreVersion: pinnedVersionSchema,
        libraryVersions: compilerLibraryVersionsSchema
      })
      .strict()
  })
  .strict();

export const firmwareUploadRequestSchema = z
  .object({
    contractVersion: z.literal("1.0.0"),
    port: portSchema,
    artifactHash: sourceHashSchema,
    sourceHash: sourceHashSchema,
    fqbn: fqbnSchema,
    toolchainProfile: toolchainProfileSchema,
    artifact: firmwareArtifactSchema
  })
  .strict();

export type FirmwareUploadRequest = z.infer<typeof firmwareUploadRequestSchema>;

export const firmwareCompileRequestSchema = z
  .object({
    contractVersion: z.literal("1.0.0"),
    requestId: compileRequestIdSchema,
    source: codeSchema.refine((value) => value.trim().length > 0, "Sketch source is empty."),
    sourceHash: sourceHashSchema,
    fqbn: fqbnSchema,
    libraries: compilerLibrariesSchema,
    toolchainProfile: toolchainProfileSchema
  })
  .strict();

export type FirmwareCompileRequest = z.infer<typeof firmwareCompileRequestSchema>;

const compileFields = {
  name: sketchNameSchema,
  boardId: boardIdSchema.optional(),
  fqbn: fqbnSchema.optional(),
  libraries: librariesSchema.optional(),
  code: codeSchema,
  installCore: z.boolean().optional()
};

const rpcParamSchemas: Record<RpcMethod, z.ZodType<Record<string, unknown>>> = {
  "agent.health": noParamsSchema,
  "agent.status": noParamsSchema,
  "boards.list": noParamsSchema,
  "boards.detect": noParamsSchema,
  "boards.search": z
    .object({
      query: safeTextArgument("Board search", 120).optional()
    })
    .strict(),
  "indexes.list": noParamsSchema,
  "indexes.add": z
    .object({
      urls: z.union([z.string().max(8192), z.array(z.string().max(2048)).max(16)]).optional(),
      url: z.string().max(2048).optional()
    })
    .strict()
    .refine((value) => value.urls !== undefined || value.url !== undefined, "Add at least one Boards Manager package URL."),
  "indexes.update": noParamsSchema,
  "cores.install": z.object({ core: coreSchema, version: pinnedVersionSchema.optional() }).strict(),
  "libraries.install": z.object({ libraries: exactLibraryInstallSpecsSchema }).strict(),
  "compiler.describe": noParamsSchema,
  "compiler.compile": firmwareCompileRequestSchema,
  "firmware.upload": firmwareUploadRequestSchema,
  "sketch.compile": z
    .object(compileFields)
    .strict()
    .refine((value) => Boolean(value.boardId || value.fqbn), "Compile requires boardId or fqbn."),
  "sketch.upload": z
    .object({ ...compileFields, port: portSchema })
    .strict()
    .refine((value) => Boolean(value.boardId || value.fqbn), "Upload requires boardId or fqbn."),
  "serial.open": z
    .object({
      port: portSchema,
      fqbn: fqbnSchema.optional(),
      baudRate: z.number().int().min(300).max(4_000_000).optional()
    })
    .strict(),
  "serial.write": z.object({ port: portSchema, data: serialDataSchema }).strict(),
  "serial.close": z.object({ port: portSchema }).strict()
};

function validationDetails(error: z.ZodError) {
  return error.issues.slice(0, 8).map((issue) => {
    const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
    return `${path}${issue.message}`;
  });
}

export function parseRpcRequest(input: unknown): ValidatedRpcRequest {
  const envelope = envelopeSchema.safeParse(input);
  if (!envelope.success) {
    throw new RpcValidationError("INVALID_REQUEST", "RPC body must contain only a method and optional params object.", validationDetails(envelope.error));
  }

  if (!rpcMethods.includes(envelope.data.method as RpcMethod)) {
    throw new RpcValidationError("UNKNOWN_METHOD", `Unknown RPC method: ${envelope.data.method}`);
  }

  const method = envelope.data.method as RpcMethod;
  const parsedParams = rpcParamSchemas[method].safeParse(envelope.data.params ?? {});
  if (!parsedParams.success) {
    throw new RpcValidationError("INVALID_REQUEST", `Invalid parameters for ${method}.`, validationDetails(parsedParams.error));
  }

  return { method, params: parsedParams.data };
}

export function isExpensiveRpcMethod(method: RpcMethod) {
  return [
    "agent.status",
    "boards.list",
    "boards.detect",
    "boards.search",
    "indexes.list",
    "indexes.add",
    "indexes.update",
    "cores.install",
    "libraries.install",
    "compiler.describe",
    "compiler.compile",
    "firmware.upload",
    "sketch.compile",
    "sketch.upload",
    "serial.open"
  ].includes(method);
}

export const sessionRequestSchema = z.object({ client: safeTextArgument("Client name", 64) }).strict();
export const confirmationDecisionSchema = z
  .object({
    decision: z.enum(["approve", "deny"]),
    reviewToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/u, "A local confirmation-page token is required.")
  })
  .strict();
