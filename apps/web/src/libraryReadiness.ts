import type { LibraryDependency } from "@abl/block-schema";
import type { CompilerLibrary, LocalAgentCompilerCapabilities } from "./compilerAdapter";

export type LibraryDiscoveryState = "idle" | "checking" | "ready" | "error";

export type LibraryReadinessStatus =
  | "not-required"
  | "checking"
  | "ready"
  | "missing"
  | "version-mismatch"
  | "unpinned"
  | "unavailable"
  | "legacy-install"
  | "legacy-ready";

export type LibraryRequirement = {
  name: string;
  version?: string;
};

export type LibraryReadiness = {
  status: LibraryReadinessStatus;
  ready: boolean;
  blocksCompile: boolean;
  requirements: LibraryRequirement[];
  installSpecs: string[];
  detail: string;
};

type LibraryReadinessInput = {
  fqbn: string;
  dependencies: readonly LibraryDependency[];
  discovery: LibraryDiscoveryState;
  capabilities?: LocalAgentCompilerCapabilities | null;
  discoveryError?: string;
  legacyInstallConfirmed?: boolean;
};

const EXACT_VERSION = /^[0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?$/u;

export function normalizeLibraryRequirements(dependencies: readonly LibraryDependency[]): LibraryRequirement[] {
  const requirements = new Map<string, LibraryRequirement>();
  for (const dependency of dependencies) {
    const name = (dependency.installName ?? dependency.name).trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase();
    const candidate: LibraryRequirement = {
      name,
      ...(dependency.version?.trim() ? { version: dependency.version.trim() } : {})
    };
    const existing = requirements.get(key);
    if (!existing) {
      requirements.set(key, candidate);
      continue;
    }
    if (existing.version !== candidate.version) {
      // Conflicting metadata is intentionally unpinned so readiness fails closed.
      requirements.set(key, { name: existing.name });
    }
  }
  return [...requirements.values()];
}

export function exactCompilerLibraries(requirements: readonly LibraryRequirement[]): CompilerLibrary[] {
  return requirements.flatMap((requirement) =>
    requirement.version && EXACT_VERSION.test(requirement.version)
      ? [{ name: requirement.name, version: requirement.version }]
      : []
  );
}

export function libraryInstallSpecs(requirements: readonly LibraryRequirement[]): string[] {
  return exactCompilerLibraries(requirements).map((library) => `${library.name}@${library.version}`);
}

function list(values: readonly string[]) {
  if (values.length <= 1) return values[0] ?? "";
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, and ${values.at(-1)}`;
}

function pluralLibraries(count: number) {
  return count === 1 ? "library" : "libraries";
}

export function collectLibraryReadiness(input: LibraryReadinessInput): LibraryReadiness {
  const requirements = normalizeLibraryRequirements(input.dependencies);
  const installSpecs = libraryInstallSpecs(requirements);
  if (requirements.length === 0) {
    return {
      status: "not-required",
      ready: true,
      blocksCompile: false,
      requirements,
      installSpecs,
      detail: "No external libraries needed."
    };
  }

  const unpinned = requirements.filter((requirement) => !requirement.version || !EXACT_VERSION.test(requirement.version));
  const isExactUno = input.fqbn.trim().toLocaleLowerCase() === "arduino:avr:uno";
  if (!isExactUno) {
    if (unpinned.length > 0) {
      return {
        status: "legacy-install",
        ready: false,
        blocksCompile: false,
        requirements,
        installSpecs,
        detail: `The legacy compiler will ask Arduino CLI to resolve ${list(unpinned.map((item) => item.name))}; no exact installed-version proof is available for this target.`
      };
    }
    return input.legacyInstallConfirmed
      ? {
          status: "legacy-ready",
          ready: true,
          blocksCompile: false,
          requirements,
          installSpecs,
          detail: `Arduino CLI accepted ${list(installSpecs)} for this target; compiler.describe proof is currently Uno-only.`
        }
      : {
          status: "legacy-install",
          ready: false,
          blocksCompile: false,
          requirements,
          installSpecs,
          detail: `Legacy compile will install ${list(installSpecs)} before building; compiler.describe proof is currently Uno-only.`
        };
  }

  if (unpinned.length > 0) {
    return {
      status: "unpinned",
      ready: false,
      blocksCompile: true,
      requirements,
      installSpecs,
      detail: `${list(unpinned.map((item) => item.name))} needs an exact catalog version before Uno firmware can compile.`
    };
  }
  if (input.discovery === "checking" || input.discovery === "idle") {
    return {
      status: "checking",
      ready: false,
      blocksCompile: true,
      requirements,
      installSpecs,
      detail: `Checking ${requirements.length} exact ${pluralLibraries(requirements.length)} with the local compiler.`
    };
  }
  if (input.discovery === "error" || !input.capabilities) {
    return {
      status: "unavailable",
      ready: false,
      blocksCompile: true,
      requirements,
      installSpecs,
      detail: input.discoveryError?.trim() || "The local compiler could not verify exact library versions."
    };
  }

  const target = input.capabilities.targets.find((candidate) => candidate.fqbn === "arduino:avr:uno");
  if (!target) {
    return {
      status: "unavailable",
      ready: false,
      blocksCompile: true,
      requirements,
      installSpecs,
      detail: "compiler.describe did not report the Arduino Uno target."
    };
  }
  const installed = new Map(target.libraries.map((library) => [library.name.trim().toLocaleLowerCase(), library]));
  const missing: string[] = [];
  const mismatches: string[] = [];
  for (const requirement of requirements) {
    const actual = installed.get(requirement.name.toLocaleLowerCase());
    if (!actual) {
      missing.push(`${requirement.name}@${requirement.version}`);
    } else if (actual.version !== requirement.version) {
      mismatches.push(`${requirement.name} needs ${requirement.version}; installed: ${actual.version}`);
    }
  }
  if (mismatches.length > 0) {
    return {
      status: "version-mismatch",
      ready: false,
      blocksCompile: true,
      requirements,
      installSpecs,
      detail: `${list(mismatches)}.`
    };
  }
  if (missing.length > 0) {
    return {
      status: "missing",
      ready: false,
      blocksCompile: true,
      requirements,
      installSpecs,
      detail: `${list(missing)} ${missing.length === 1 ? "is" : "are"} not installed.`
    };
  }
  return {
    status: "ready",
    ready: true,
    blocksCompile: false,
    requirements,
    installSpecs,
    detail: `${list(installSpecs)} ${installSpecs.length === 1 ? "is" : "are"} installed.`
  };
}
