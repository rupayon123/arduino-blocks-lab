import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ATMEGA328P_FLASH_BYTES, UNO_BUILTIN_LED, UnoAvrRunner, decodeIntelHex } from "../src";

const blinkHex = readFileSync(new URL("../fixtures/BlinkUno/BlinkUno.ino.hex", import.meta.url), "utf8");

describe("decodeIntelHex", () => {
  it("loads compiled firmware into erased ATmega328P flash", () => {
    const flash = decodeIntelHex(blinkHex);

    expect(flash).toHaveLength(ATMEGA328P_FLASH_BYTES);
    expect(Array.from(flash.slice(0, 4))).toEqual([0x0c, 0x94, 0x5c, 0x00]);
    expect(flash.at(-1)).toBe(0xff);
  });

  it("rejects corrupt firmware instead of executing it", () => {
    const corrupt = blinkHex.replace(":10000000", ":10000001");
    expect(() => decodeIntelHex(corrupt)).toThrow("checksum");
  });
});

describe("UnoAvrRunner", () => {
  it("executes compiled Uno Blink firmware with deterministic PORTB5 transitions", () => {
    const firstRun = new UnoAvrRunner(blinkHex).runUntilTransitions(UNO_BUILTIN_LED, {
      count: 4,
      maxCycles: 1_000_000
    });
    const secondRun = new UnoAvrRunner(blinkHex).runUntilTransitions(UNO_BUILTIN_LED, {
      count: 4,
      maxCycles: 1_000_000
    });

    expect(firstRun).toEqual(secondRun);
    expect(firstRun.map(({ level }) => level)).toEqual(["high", "low", "high", "low"]);
    expect(firstRun.every(({ port, pin }) => port === "B" && pin === 5)).toBe(true);

    const intervals = firstRun.slice(1).map((transition, index) => transition.cycle - firstRun[index]!.cycle);
    for (const interval of intervals) {
      expect(interval).toBeGreaterThanOrEqual(150_000);
      expect(interval).toBeLessThanOrEqual(180_000);
    }
  });

  it("fails clearly when firmware does not produce the requested transition", () => {
    const runner = new UnoAvrRunner(blinkHex);
    expect(() => runner.runUntilTransitions({ port: "C", pin: 0 }, { count: 1, maxCycles: 10_000 })).toThrow(
      "Observed 0/1 transitions"
    );
  });
});
