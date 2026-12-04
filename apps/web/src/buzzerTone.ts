import type { FirmwareCircuitRuntimeSnapshot, FirmwareSimulationPinTransition } from "./firmwareSimulation/protocol";

type SignalSnapshot = Pick<FirmwareCircuitRuntimeSnapshot, "pinModes" | "pinTransitions" | "virtualTimeUs">;

export function measureBuzzerTone(snapshot: SignalSnapshot, pin: string) {
  if (snapshot.pinModes[pin] !== "output") return undefined;
  const recent: FirmwareSimulationPinTransition[] = [];
  for (let index = snapshot.pinTransitions.length - 1; index >= 0 && recent.length < 5; index -= 1) {
    const edge = snapshot.pinTransitions[index];
    if (edge?.pin === pin) recent.push(edge);
  }

  const [last, previous, middle, earlier, oldest] = recent;
  if (!last || !previous || !middle || !earlier || !oldest) return undefined;
  if (last.value !== middle.value || middle.value !== oldest.value ||
      last.value === previous.value || middle.value === earlier.value) return undefined;
  const latestPeriod = last.atUs - middle.atUs;
  const previousPeriod = middle.atUs - oldest.atUs;
  if (latestPeriod <= 0 || previousPeriod <= 0 ||
      Math.abs(latestPeriod - previousPeriod) > Math.min(latestPeriod, previousPeriod) * 0.05) return undefined;
  const periodUs = (latestPeriod + previousPeriod) / 2;
  const frequencyHz = 1_000_000 / periodUs;
  if (frequencyHz < 30 || frequencyHz > 25_000 || snapshot.virtualTimeUs - last.atUs > periodUs) return undefined;
  return { frequencyHz, periodUs };
}
