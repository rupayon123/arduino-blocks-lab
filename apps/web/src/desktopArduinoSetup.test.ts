import { describe, expect, it, vi } from "vitest";
import {
  DESKTOP_ARDUINO_CLI_VERSION,
  DESKTOP_UNO_CORE_VERSION,
  isDesktopAppUrl,
  prepareDesktopArduinoUno
} from "./desktopArduinoSetup";

const capabilities = {
  contractVersion: "1.0.0" as const,
  targets: [
    {
      fqbn: "arduino:avr:uno",
      toolchainProfile: `arduino-cli-${DESKTOP_ARDUINO_CLI_VERSION}/arduino-avr-${DESKTOP_UNO_CORE_VERSION}`,
      compiler: "avr-g++",
      compilerVersion: "7.3.0-atmel3.6.1-arduino7",
      libraries: [{ name: "Servo", version: "1.3.0" }]
    }
  ]
};

describe("desktop Arduino setup", () => {
  it("recognizes only the exact packaged desktop origin", () => {
    expect(isDesktopAppUrl("abl://app/#workspace")).toBe(true);
    expect(isDesktopAppUrl("abl://app/?agentPort=48123#workspace")).toBe(true);
    expect(isDesktopAppUrl("https://rupayon123.github.io/arduino-blocks-lab/")).toBe(false);
    expect(isDesktopAppUrl("abl://other/#workspace")).toBe(false);
    expect(isDesktopAppUrl("not a URL")).toBe(false);
  });

  it("updates indexes, installs the pinned Uno core and exact libraries, then requires compiler proof", async () => {
    const calls: Array<{ method: string; params: unknown; options: unknown }> = [];
    const rpc = vi.fn(async (method: string, params?: Record<string, unknown>, options?: unknown) => {
      calls.push({ method, params, options });
      return { ok: true, data: {} };
    });
    const describe = vi.fn(async () => capabilities);

    await expect(prepareDesktopArduinoUno({
      installCore: true,
      libraries: [{ name: "Servo", version: "1.3.0" }],
      rpc,
      describe
    })).resolves.toEqual(capabilities);

    expect(calls.map(({ method }) => method)).toEqual(["indexes.update", "cores.install", "libraries.install"]);
    expect(calls[1]?.params).toEqual({ core: "arduino:avr", version: DESKTOP_UNO_CORE_VERSION });
    expect(calls[2]?.params).toEqual({ libraries: ["Servo@1.3.0"] });
    expect(calls.map(({ options }) => options)).toEqual([
      expect.objectContaining({ maxAttempts: 1 }),
      expect.objectContaining({ maxAttempts: 1 }),
      expect.objectContaining({ maxAttempts: 1 })
    ]);
    expect(describe).toHaveBeenCalledWith(rpc);
  });

  it("skips core and library mutations when only readiness proof is needed", async () => {
    const rpc = vi.fn();
    await prepareDesktopArduinoUno({ installCore: false, libraries: [], rpc, describe: async () => capabilities });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not claim readiness when an RPC or the exact compiler profile is unavailable", async () => {
    const rejectedRpc = vi.fn(async () => ({ ok: false, error: "index offline" }));
    await expect(prepareDesktopArduinoUno({ installCore: true, libraries: [], rpc: rejectedRpc, describe: async () => capabilities }))
      .rejects.toThrow(/index offline/);

    await expect(prepareDesktopArduinoUno({
      installCore: false,
      libraries: [],
      rpc: vi.fn(),
      describe: async () => ({ ...capabilities, targets: [] })
    })).rejects.toThrow(/did not prove/i);
  });
});
