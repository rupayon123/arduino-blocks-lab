import { MAX_FIRMWARE_ADVANCE_MICROSECONDS, UNO_CLOCK_HZ } from "@abl/avr-simulator";
import {
  FIRMWARE_SIMULATION_PROTOCOL_VERSION,
  type FirmwareSimulationCapabilityReport,
  type FirmwareSimulationIsolation
} from "./protocol";

export const MAX_FIRMWARE_SIMULATION_ADVANCE_US = MAX_FIRMWARE_ADVANCE_MICROSECONDS;

export function createFirmwareSimulationCapabilityReport(
  isolation: FirmwareSimulationIsolation
): FirmwareSimulationCapabilityReport {
  return {
    protocolVersion: FIRMWARE_SIMULATION_PROTOCOL_VERSION,
    backend: "avr8js-uno-v1",
    boardId: "arduino-uno",
    fqbn: "arduino:avr:uno",
    mcu: "atmega328p",
    clockHz: UNO_CLOCK_HZ,
    isolation,
    deterministic: true,
    virtualTimeUnit: "microsecond",
    maximumAdvanceUs: MAX_FIRMWARE_SIMULATION_ADVANCE_US,
    supports: {
      compiledIntelHex: true,
      runPauseReset: true,
      scheduledDigitalInputs: true,
      scheduledAnalogInputs: true,
      timestampedSketchSerial: true,
      pinSnapshots: true,
      componentOutputMapping: "gpio-and-adc"
    },
    fidelity: {
      cpu: "instruction-level",
      digitalIo: "peripheral-model",
      analogInput: "adc-model",
      serial: "usart0-model",
      componentModels: "selected-protocol-models",
      electricalPhysics: "unsupported"
    },
    limitations: [
      "Compiled firmware simulation currently supports Arduino Uno / ATmega328P artifacts only.",
      "Exact component protocols are modeled for HC-SR04 trigger/echo timing, DHT11/DHT22, PCF8574-backed HD44780 LCDs, WS2812/NeoPixel GRB frames, and Arduino Servo command pulses; other parts use mapped GPIO/ADC state.",
      "PWM pins expose their instantaneous digital level unless a listed selected-protocol model reconstructs the higher-level command.",
      "Serial events contain newline-terminated bytes transmitted by the sketch on USART0 only.",
      "Session virtual time follows explicit advance requests; event timestamps retain the actual AVR instruction-cycle boundary.",
      "Ideal two-resistor dividers between fixed Uno rails can drive ADC inputs. General circuit voltages, current, contention, breadboard parasitics, and component damage are outside this model."
    ]
  };
}
