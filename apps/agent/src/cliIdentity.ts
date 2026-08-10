export type ExpectedArduinoCliIdentity = {
  version: string;
  commit: string;
};

type ArduinoCliIdentityEnvironment = {
  ABL_EXPECTED_ARDUINO_CLI_VERSION?: string;
  ABL_EXPECTED_ARDUINO_CLI_COMMIT?: string;
};

const exactVersionPattern = /^[0-9]+(?:\.[0-9]+){1,2}(?:[-+][0-9A-Za-z.-]+)?$/u;
const commitPattern = /^[0-9a-f]{7,64}$/u;

export function expectedArduinoCliIdentityFromEnv(
  env: ArduinoCliIdentityEnvironment
): ExpectedArduinoCliIdentity | undefined {
  const version = env.ABL_EXPECTED_ARDUINO_CLI_VERSION?.trim();
  const commit = env.ABL_EXPECTED_ARDUINO_CLI_COMMIT?.trim();
  if (!version && !commit) return undefined;
  if (!version || !commit) {
    throw new Error("Expected Arduino CLI version and commit must be configured together.");
  }
  if (!exactVersionPattern.test(version) || !commitPattern.test(commit)) {
    throw new Error("Expected Arduino CLI identity contains an invalid version or commit.");
  }
  return { version, commit };
}

export function assertExpectedArduinoCliIdentity(
  value: unknown,
  expected: ExpectedArduinoCliIdentity | undefined
): void {
  if (!expected) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Arduino CLI identity response is not an object.");
  }
  const identity = value as Record<string, unknown>;
  if (
    identity.Application !== "arduino-cli" ||
    identity.VersionString !== expected.version ||
    identity.Commit !== expected.commit
  ) {
    throw new Error(
      `Arduino CLI identity must match ${expected.version}/${expected.commit}; hardware commands are disabled.`
    );
  }
}
