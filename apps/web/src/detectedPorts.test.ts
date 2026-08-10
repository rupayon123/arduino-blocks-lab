import { describe, expect, it } from "vitest";
import {
  chooseRecognizedPort,
  detectedPortsMessage,
  parseDetectedPorts
} from "./detectedPorts";

const cliResponse = {
  detected_ports: [
    {
      port: {
        address: "/dev/cu.debug-console",
        label: "/dev/cu.debug-console",
        protocol: "serial",
        protocol_label: "Serial Port"
      }
    },
    {
      port: {
        address: "/dev/cu.usbmodem101",
        label: "Arduino Uno",
        protocol: "serial",
        protocol_label: "Serial Port (USB)"
      },
      matching_boards: [{ name: "Arduino Uno", fqbn: "arduino:avr:uno" }]
    }
  ]
};

describe("detected Arduino ports", () => {
  it("keeps unidentified serial ports visible without treating them as boards", () => {
    expect(parseDetectedPorts(cliResponse)).toEqual([
      {
        address: "/dev/cu.debug-console",
        label: "/dev/cu.debug-console",
        protocol: "serial",
        recognized: false
      },
      {
        address: "/dev/cu.usbmodem101",
        label: "Arduino Uno",
        protocol: "serial",
        recognized: true,
        fqbn: "arduino:avr:uno"
      }
    ]);
  });

  it("auto-selects only an identified board and never an unknown system port", () => {
    const ports = parseDetectedPorts(cliResponse);
    expect(chooseRecognizedPort(ports, "/dev/cu.debug-console")?.address).toBe("/dev/cu.usbmodem101");
    expect(chooseRecognizedPort(ports, "/dev/cu.usbmodem101")?.address).toBe("/dev/cu.usbmodem101");
    expect(chooseRecognizedPort(ports.slice(0, 1), "/dev/cu.debug-console")).toBeUndefined();
  });

  it("reports identified boards separately from manual serial choices", () => {
    expect(detectedPortsMessage(parseDetectedPorts(cliResponse))).toBe(
      "Detected 1 Arduino board and 1 unidentified serial port."
    );
    expect(detectedPortsMessage(parseDetectedPorts({ detected_ports: cliResponse.detected_ports.slice(0, 1) }))).toBe(
      "No Arduino board was identified. Found 1 other serial port; choose it manually only if you know it is your board."
    );
  });

  it("supports the older boards field and ignores malformed entries", () => {
    expect(
      parseDetectedPorts([
        { address: "COM4", boards: [{ name: "Uno", fqbn: "arduino:avr:uno" }] },
        { label: "missing address" },
        null
      ])
    ).toEqual([
      { address: "COM4", label: "Uno", recognized: true, fqbn: "arduino:avr:uno" }
    ]);
  });
});
