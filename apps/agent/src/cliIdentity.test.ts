import { describe, expect, it } from "vitest";
import {
  assertExpectedArduinoCliIdentity,
  expectedArduinoCliIdentityFromEnv
} from "./cliIdentity";

describe("desktop Arduino CLI identity enforcement", () => {
  const exact = {
    Application: "arduino-cli",
    VersionString: "1.5.1",
    Commit: "01f3d4f2b"
  };

  it("accepts no expectation for the hosted-web/development helper", () => {
    expect(expectedArduinoCliIdentityFromEnv({})).toBeUndefined();
    expect(() => assertExpectedArduinoCliIdentity(exact, undefined)).not.toThrow();
  });

  it("requires version and commit together", () => {
    expect(() => expectedArduinoCliIdentityFromEnv({
      ABL_EXPECTED_ARDUINO_CLI_VERSION: "1.5.1"
    })).toThrow(/together/i);
    expect(() => expectedArduinoCliIdentityFromEnv({
      ABL_EXPECTED_ARDUINO_CLI_COMMIT: "01f3d4f2b"
    })).toThrow(/together/i);
  });

  it("accepts only the exact expected application, version, and commit", () => {
    const expected = expectedArduinoCliIdentityFromEnv({
      ABL_EXPECTED_ARDUINO_CLI_VERSION: "1.5.1",
      ABL_EXPECTED_ARDUINO_CLI_COMMIT: "01f3d4f2b"
    });
    expect(() => assertExpectedArduinoCliIdentity(exact, expected)).not.toThrow();

    for (const payload of [
      { ...exact, Application: "lookalike" },
      { ...exact, VersionString: "9.9.9" },
      { ...exact, Commit: "wrong" },
      { Application: "arduino-cli", VersionString: "1.5.1" },
      null
    ]) {
      expect(() => assertExpectedArduinoCliIdentity(payload, expected)).toThrow(/identity/i);
    }
  });

  it("rejects unsafe expectation values at startup", () => {
    expect(() => expectedArduinoCliIdentityFromEnv({
      ABL_EXPECTED_ARDUINO_CLI_VERSION: "latest",
      ABL_EXPECTED_ARDUINO_CLI_COMMIT: "01f3d4f2b"
    })).toThrow(/invalid/i);
    expect(() => expectedArduinoCliIdentityFromEnv({
      ABL_EXPECTED_ARDUINO_CLI_VERSION: "1.5.1",
      ABL_EXPECTED_ARDUINO_CLI_COMMIT: "../../wrong"
    })).toThrow(/invalid/i);
  });
});
