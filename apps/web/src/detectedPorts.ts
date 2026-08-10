export type DetectedPort = {
  address: string;
  label: string;
  protocol?: string;
  recognized: boolean;
  fqbn?: string;
};

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as UnknownRecord
    : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function parseDetectedPorts(data: unknown): DetectedPort[] {
  const root = record(data);
  const entries = Array.isArray(data)
    ? data
    : Array.isArray(root?.detected_ports)
      ? root.detected_ports
      : [];
  const seen = new Set<string>();
  const result: DetectedPort[] = [];

  for (const entry of entries) {
    const item = record(entry);
    if (!item) continue;
    const port = record(item.port);
    const address = nonEmptyString(item.address) ?? nonEmptyString(port?.address);
    if (!address || seen.has(address)) continue;
    seen.add(address);

    const possibleBoards = Array.isArray(item.matching_boards)
      ? item.matching_boards
      : Array.isArray(item.boards)
        ? item.boards
        : [];
    const board = possibleBoards.map(record).find((candidate) => nonEmptyString(candidate?.fqbn));
    const fqbn = nonEmptyString(board?.fqbn);
    const label =
      nonEmptyString(board?.name) ??
      nonEmptyString(item.label) ??
      nonEmptyString(port?.label) ??
      nonEmptyString(item.protocol_label) ??
      nonEmptyString(port?.protocol_label) ??
      address;
    const protocol = nonEmptyString(item.protocol) ?? nonEmptyString(port?.protocol);
    result.push({
      address,
      label,
      ...(protocol ? { protocol } : {}),
      recognized: Boolean(fqbn),
      ...(fqbn ? { fqbn } : {})
    });
  }

  return result;
}

export function chooseRecognizedPort(
  ports: readonly DetectedPort[],
  currentAddress: string
): DetectedPort | undefined {
  const current = ports.find((port) => port.address === currentAddress && port.recognized);
  return current ?? ports.find((port) => port.recognized);
}

function countLabel(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function detectedPortsMessage(ports: readonly DetectedPort[]): string {
  const recognized = ports.filter((port) => port.recognized).length;
  const unidentified = ports.length - recognized;
  if (recognized > 0) {
    return `Detected ${countLabel(recognized, "Arduino board")}${
      unidentified > 0 ? ` and ${countLabel(unidentified, "unidentified serial port")}` : ""
    }.`;
  }
  if (unidentified > 0) {
    return `No Arduino board was identified. Found ${countLabel(unidentified, "other serial port")}; choose ${
      unidentified === 1 ? "it" : "one"
    } manually only if you know it is your board.`;
  }
  return "No Arduino board or serial port was detected. Check the USB data cable, then try again.";
}
