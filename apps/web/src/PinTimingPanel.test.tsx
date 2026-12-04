// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PinTimingPanel } from "./PinTimingPanel";
import type { FirmwareSimulationPinTransition } from "./firmwareSimulation/protocol";

it("measures completed pulses, exports the selected pin, and clears the previous run", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onExport = vi.fn();
  const pinTransitions: FirmwareSimulationPinTransition[] = [
    { sequence: 0, pin: "A0", cycle: 16, atUs: 1, value: true },
    { sequence: 1, pin: "D13", cycle: 32, atUs: 2, value: true },
    { sequence: 2, pin: "D13", cycle: 16032, atUs: 1002, value: false },
    { sequence: 3, pin: "A0", cycle: 19200, atUs: 1200, value: false },
    { sequence: 4, pin: "D13", cycle: 32032, atUs: 2002, value: true },
  ];

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(container);
  try {
    act(() => root.render(<PinTimingPanel snapshot={{ pinTransitions, virtualTimeUs: 2200, cycles: 35200 }} onExport={onExport} />));
    expect(Array.from(container.querySelectorAll("dd"), (cell) => cell.textContent)).toEqual(["1 ms", "1 ms", "500 Hz", "50%"]);
    expect(container.querySelector(".pin-timing-wave path")?.getAttribute("d")).toContain("V 75");
    const comparison = container.querySelectorAll("select")[1]!;
    expect(Array.from(comparison.options, (option) => option.value)).not.toContain("D13");
    act(() => {
      comparison.value = "A0";
      comparison.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const firstEdge = (pin: string) => container.querySelector(`[data-pin="${pin}"] path`)?.getAttribute("d");
    expect(firstEdge("A0")).toMatch(/^M 0\.0000 25 /);
    expect(Number(firstEdge("D13")?.split(" ")[1])).toBeCloseTo(1000 / 2199, 4);
    expect(container.querySelector(".pin-timing-edges caption")?.textContent).toBe("Latest 5 transitions on D13 and A0");
    const compareTable = container.querySelector(".pin-timing-comparison")!;
    expect(Array.from(compareTable.querySelectorAll("thead th"), (cell) => cell.textContent)).toEqual(["Measurement", "D13", "A0"]);
    expect(Array.from(compareTable.querySelectorAll("tbody tr:last-child > *"), (cell) => cell.textContent)).toEqual(["Duty cycle", "50%", "—"]);
    expect(compareTable.querySelector("tbody tr:last-child th")?.getAttribute("scope")).toBe("row");
    const cycleRows = Array.from(container.querySelectorAll("details table.pin-timing-comparison tbody tr"), (row) =>
      Array.from(row.children, (cell) => cell.textContent));
    expect(cycleRows).toEqual([
      ["Complete cycles", "1", "0"], ["Mean period", "2 ms", "—"],
      ["Shortest period", "2 ms", "—"], ["Longest period", "2 ms", "—"], ["Period variation", "—", "—"]
    ]);
    const [, , markerA, markerB] = container.querySelectorAll("select");
    const output = container.querySelector("output");
    act(() => {
      markerA!.value = "D13:16032:0";
      markerA!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(markerB!.querySelector<HTMLOptionElement>('option[value="D13:16032:0"]')?.disabled).toBe(true);
    act(() => {
      markerB!.value = "A0:19200:0";
      markerB!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(output?.textContent).toContain("198 µs");
    expect(container.querySelectorAll("[data-marker='A']")).toHaveLength(2);
    const zoom = container.querySelector<HTMLButtonElement>(".pin-timing-markers button")!;
    act(() => zoom.click());
    expect(zoom.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".pin-timing-axis")?.textContent).toBe("972.3 µs1.2297 ms");
    act(() => root.render(<PinTimingPanel snapshot={{
      pinTransitions: pinTransitions.map((edge) => ({ ...edge, sequence: edge.sequence + 8 })),
      virtualTimeUs: 2500,
      cycles: 40000
    }} onExport={onExport} />));
    expect(output?.textContent).toContain("198 µs");
    act(() => root.render(<PinTimingPanel captureKey="reset" snapshot={{ pinTransitions, virtualTimeUs: 2200, cycles: 35200 }} onExport={onExport} />));
    expect(container.querySelector("output")?.textContent).toBe("Choose two edges to measure elapsed time.");
    expect(container.querySelector("[data-marker]")).toBeNull();
    container.querySelector("button")!.click();
    expect(onExport).toHaveBeenLastCalledWith("D13-A0", [
      "pin,cpu_cycle,time_us,level", "A0,16,1,1", "D13,32,2,1", "D13,16032,1002,0",
      "A0,19200,1200,0", "D13,32032,2002,1", ""
    ].join("\n"), "csv");
    const vcd = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Export VCD")!;
    vcd.click();
    const vcdCall = onExport.mock.lastCall;
    expect(vcdCall?.[0]).toBe("D13-A0");
    expect(vcdCall?.[2]).toBe("vcd");
    expect(vcdCall?.[1]).toContain('$var wire 1 ! D13 $end\n$var wire 1 " A0 $end');
    expect(vcdCall?.[1]).toContain('#0\n$dumpvars\nx!\nx"\n$end\n1"\n#1000000\n1!');
    expect(vcdCall?.[1]?.trimEnd()).toMatch(/#2199000000$/);
    act(() => {
      comparison.value = "";
      comparison.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const select = container.querySelector("select")!;
    act(() => {
      select.value = "A0";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector(".pin-timing-edges caption")?.textContent).toBe("Latest 2 transitions on A0");
    expect(Array.from(container.querySelectorAll("dd"), (cell) => cell.textContent)).toEqual(["1.199 ms", "—", "—", "—"]);
    const exportButton = container.querySelector("button")!;
    exportButton.click();
    expect(onExport).toHaveBeenCalledWith("A0", "pin,cpu_cycle,time_us,level\nA0,16,1,1\nA0,19200,1200,0\n", "csv");

    act(() => root.render(<PinTimingPanel snapshot={{ pinTransitions: [], virtualTimeUs: 0, cycles: 0 }} onExport={onExport} />));
    expect(exportButton.disabled).toBe(true);
    expect(vcd.disabled).toBe(true);
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).toContain("No digital transitions captured on A0");
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("summarizes only complete cycles and measures period variation within each retained pin history", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const sample = [
    ["D13", 1, false], ["D13", 10, true], ["D2", 15, true],
    ["D13", 20, false], ["D2", 35, false], ["D13", 40, true], ["D2", 55, true],
    ["D13", 60, false], ["D2", 75, false], ["D13", 90, true], ["D2", 95, true],
    ["D13", 110, false]
  ] as const;
  const pinTransitions = sample.map(([pin, atUs, value], sequence) => ({
    pin, atUs, value, sequence, cycle: atUs * 16
  }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(container);
  try {
    act(() => root.render(<PinTimingPanel snapshot={{ pinTransitions, virtualTimeUs: 125, cycles: 2000 }} />));
    const comparison = container.querySelectorAll("select")[1]!;
    act(() => {
      comparison.value = "D2";
      comparison.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const rows = Array.from(container.querySelectorAll("details table.pin-timing-comparison tbody tr"), (row) =>
      Array.from(row.children, (cell) => cell.textContent));
    expect(rows).toEqual([
      ["Complete cycles", "2", "2"], ["Mean period", "40 µs", "40 µs"],
      ["Shortest period", "30 µs", "40 µs"], ["Longest period", "50 µs", "40 µs"],
      ["Period variation", "20 µs", "0 µs"]
    ]);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("measures the first matching response before the next start-pin transition", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onExport = vi.fn();
  const sample = [
    ["D2", 1, true], ["D13", 2, false], ["D2", 3, false], ["D2", 5, true],
    ["D13", 6, true], ["D13", 9, false], ["D2", 10, false], ["D13", 12, true],
    ["D13", 13, false], ["D13", 14, true], ["D2", 15, true], ["D13", 16, false],
    ["D2", 22, false], ["D13", 22, true], ["D2", 23, true], ["D13", 27, false],
  ] as const;
  const edges = sample.map(([pin, atUs, value], sequence) => ({ pin, atUs, value, sequence, cycle: atUs * 16 }));
  function select(label: string, value: string) {
    const field = [...container.querySelectorAll("label")].find(node => node.textContent?.startsWith(label))
      ?.querySelector("select");
    expect(field).toBeDefined();
    act(() => {
      field!.value = value;
      field!.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    const render = (pinTransitions: FirmwareSimulationPinTransition[], truncatedPinHistories?: string[]) => act(() =>
      root.render(<PinTimingPanel snapshot={{ pinTransitions, truncatedPinHistories, virtualTimeUs: 30, cycles: 480 }} onExport={onExport} />));
    const measurements = () => [...container.querySelectorAll(".pin-timing-delay dd")].map(cell => cell.textContent);
    const exportButton = () => container.querySelector<HTMLButtonElement>(".pin-timing-delay button")!;
    const columns = "start_pin,start_edge,start_cpu_cycle,start_time_us,response_pin,response_edge,response_cpu_cycle,response_time_us,delay_cpu_cycles,delay_us";
    const sameCycle = "D2,falling,352,22,D13,rising,352,22,0,0";
    render(edges);
    select("Uno pin", "D2");
    select("Compare with", "D13");
    select("Start edge on D2", "falling");
    expect(measurements()).toEqual(["2", "0 µs · 0 CPU cycles", "0 µs", "2 µs"]);
    exportButton().click();
    expect(onExport).toHaveBeenLastCalledWith("D2-falling-D13-rising-response", [
      columns, "D2,falling,160,10,D13,rising,192,12,32,2", sameCycle, ""
    ].join("\n"), "csv");

    render(edges.filter(edge => edge.pin === "D2" || edge.atUs >= 12), ["D13"]);
    expect(measurements()).toEqual(["1", "0 µs · 0 CPU cycles", "0 µs", "0 µs"]);
    exportButton().click();
    expect(onExport).toHaveBeenLastCalledWith("D2-falling-D13-rising-response", [columns, sameCycle, ""].join("\n"), "csv");
    select("Response edge on D13", "falling");
    expect(measurements()).toEqual(["0", "—", "—", "—"]);
    expect(container.querySelector(".pin-timing-delay")?.textContent).toContain("No matching edge pairs");
    expect(exportButton().disabled).toBe(true);

    render([]);
    expect(container.querySelector(".pin-timing-delay")).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("runs to edges on either displayed pin without resetting comparison measurements", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const onRunToEdge = vi.fn();
  const pinTransitions = [
    { sequence: 0, pin: "D2", cycle: 16, atUs: 1, value: false },
    { sequence: 1, pin: "D8", cycle: 32, atUs: 2, value: true },
  ];
  function select(label: string, value: string) {
    const field = [...container.querySelectorAll("label")].find(node => node.textContent?.startsWith(label))
      ?.querySelector("select");
    expect(field).toBeDefined();
    act(() => {
      field!.value = value;
      field!.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  const run = () => [...container.querySelectorAll("button")].find(button => button.textContent === "Run to edge")!;
  try {
    act(() => root.render(<PinTimingPanel
      snapshot={{ pinTransitions, virtualTimeUs: 3, cycles: 48 }}
      onRunToEdge={onRunToEdge} />));
    select("Uno pin", "D2");
    select("Compare with", "D8");
    select("Marker A", "D2:16:0");
    select("Marker B", "D8:32:1");
    select("Trigger pin", "D8");
    run().click();
    expect(onRunToEdge).toHaveBeenLastCalledWith({ pin: "D8", value: true });
    expect(container.querySelector('[aria-label="Elapsed time"]')?.textContent).toBe("1 µs · 16 CPU cycles");

    select("Trigger pin", "D2");
    select("Stop on", "low");
    run().click();
    expect(onRunToEdge).toHaveBeenLastCalledWith({ pin: "D2", value: false });
    select("Trigger pin", "D8");
    select("Compare with", "");
    run().click();
    expect(onRunToEdge).toHaveBeenLastCalledWith({ pin: "D2", value: false });
    select("Compare with", "D8");
    run().click();
    expect(onRunToEdge).toHaveBeenLastCalledWith({ pin: "D2", value: false });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("can measure an earlier quiet edge alongside a busy signal and zoom to it", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const quiet = { sequence: 0, pin: "D2", cycle: 800, atUs: 50, value: true };
  const busy = Array.from({ length: 100 }, (_, index) => ({
    sequence: index + 1, pin: "D13", cycle: 1600 + index * 16, atUs: 100 + index, value: index % 2 === 0,
  }));
  const select = (index: number, value: string) => {
    const field = container.querySelectorAll("select")[index]!;
    act(() => {
      field.value = value;
      field.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(container);
  try {
    act(() => root.render(<PinTimingPanel snapshot={{
      pinTransitions: [quiet, ...busy], virtualTimeUs: 200, cycles: 3200,
    }} />));
    select(1, "D2");
    select(2, "D2:800:1");
    select(3, "D13:3184:0");

    expect(container.querySelector('[aria-label="Elapsed time"]')?.textContent).toBe("149 µs · 2,384 CPU cycles");
    expect(container.querySelector(".pin-timing-axis")?.textContent).toBe("175 µs200 µs");
    expect(container.querySelector("[data-marker='A']")).toBeNull();

    const zoom = container.querySelector<HTMLButtonElement>(".pin-timing-markers button")!;
    act(() => zoom.click());
    expect(zoom.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".pin-timing-axis")?.textContent).toBe("50 µs200 µs");
    expect(container.querySelectorAll("[data-marker='A']")).toHaveLength(2);
    expect(container.querySelectorAll(".pin-timing-wave path")).toHaveLength(2);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("browses earlier waveform edges without moving the page as new edges arrive", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const edges = Array.from({ length: 80 }, (_, index) => ({
    sequence: index, pin: "D13", cycle: index * 16, atUs: index, value: index % 2 === 0
  }));
  const render = (from: number, to: number) => act(() => root.render(<PinTimingPanel snapshot={{
    pinTransitions: edges.slice(from, to), virtualTimeUs: to, cycles: to * 16
  }} />));
  const history = () => container.querySelector(".pin-timing-history")!;
  const buttons = () => [...history().querySelectorAll("button")];
  const range = () => history().querySelector("p")?.textContent;
  const axis = () => container.querySelector(".pin-timing-axis")?.textContent;
  try {
    render(0, 60);
    const [oldest, earlier, later, latest] = buttons();
    expect(range()).toBe("Edges 36–60 of 60 retained");
    expect(later?.getAttribute("aria-disabled")).toBe("true");
    act(() => oldest?.click());
    expect(range()).toBe("Edges 1–25 of 60 retained");
    expect(axis()).toBe("0 µs24 µs");
    expect(oldest?.getAttribute("aria-disabled")).toBe("true");
    act(() => latest?.click());
    expect(range()).toBe("Edges 36–60 of 60 retained");
    act(() => earlier?.click());
    expect(range()).toBe("Edges 11–35 of 60 retained");
    expect(axis()).toBe("10 µs34 µs");
    expect(container.querySelector(".pin-timing-edges caption")?.textContent).toBe("Transitions 11–35 on D13");
    const marker = container.querySelector<HTMLSelectElement>(".pin-timing-markers select")!;
    act(() => {
      marker.value = "D13:160:1";
      marker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    render(0, 70);
    expect(range()).toBe("Edges 11–35 of 70 retained");
    expect(axis()).toBe("10 µs34 µs");
    act(() => earlier?.click());
    expect(range()).toBe("Edges 1–10 of 70 retained");
    expect(earlier?.getAttribute("aria-disabled")).toBe("true");
    expect(marker.value).toBe("D13:160:1");
    act(() => later?.click());
    expect(range()).toBe("Edges 11–35 of 70 retained");
    render(40, 80);
    expect(range()).toBe("Edges 1–25 of 40 retained");
    expect(axis()).toBe("40 µs64 µs");
    expect(marker.value).toBe("");
    act(() => latest?.click());
    expect(range()).toBe("Edges 16–40 of 40 retained");
    expect(axis()).toBe("55 µs80 µs");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("uses HIGH time from the last complete cycle even when the next HIGH pulse has ended", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const pinTransitions = [
    { cycle: 16, value: true },
    { cycle: 80, value: false },
    { cycle: 272, value: true },
    { cycle: 400, value: false },
  ].map((edge, sequence) => ({ ...edge, sequence, pin: "D13", atUs: edge.cycle / 16 }));

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(container);
  try {
    const render = (count: number) => act(() => root.render(<PinTimingPanel snapshot={{
      pinTransitions: pinTransitions.slice(0, count), virtualTimeUs: 30, cycles: 480,
    }} />));
    const measurements = () => Array.from(container.querySelectorAll("dd"), (cell) => cell.textContent);
    render(2);
    expect(measurements()).toEqual(["4 µs", "—", "—", "—"]);
    render(4);
    expect(measurements()).toEqual(["8 µs", "12 µs", "62,500 Hz", "25%"]);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
