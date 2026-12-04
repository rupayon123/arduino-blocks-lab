import { UNO_CLOCK_HZ } from "@abl/avr-simulator";
import type { FirmwareSimulationPinTransition } from "./firmwareSimulation/protocol";

const picosecondsPerCycle = 1_000_000_000_000n / BigInt(UNO_CLOCK_HZ);
const identifiers = ["!", '"'];

export function createPinCaptureVcd(
  pins: readonly [string] | readonly [string, string],
  edges: readonly FirmwareSimulationPinTransition[],
  endCycle: number
): string {
  const signals = new Map(pins.map((pin, index) => [pin, identifiers[index]!]));
  const startCycle = edges[0]?.cycle ?? 0;
  const lines = [
    "$version Arduino Blocks Lab $end",
    "$timescale 1 ps $end",
    `$comment Capture begins at Uno CPU cycle ${startCycle}. Unknown levels precede the first retained edge on each signal. $end`,
    "$scope module uno $end",
    ...Array.from(signals, ([pin, id]) => `$var wire 1 ${id} ${pin} $end`),
    "$upscope $end",
    "$enddefinitions $end",
    "#0",
    "$dumpvars",
    ...Array.from(signals.values(), (id) => `x${id}`),
    "$end"
  ];

  let cycle = startCycle;
  for (const edge of edges) {
    const id = signals.get(edge.pin);
    if (id === undefined) continue;
    if (edge.cycle !== cycle) {
      cycle = edge.cycle;
      lines.push(`#${BigInt(cycle - startCycle) * picosecondsPerCycle}`);
    }
    lines.push(`${Number(edge.value)}${id}`);
  }
  if (endCycle > cycle) lines.push(`#${BigInt(endCycle - startCycle) * picosecondsPerCycle}`);

  return `${lines.join("\n")}\n`;
}
