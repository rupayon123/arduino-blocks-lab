import { useState } from "react";
import { createPinCaptureVcd } from "./pinCaptureVcd";
import {
  FIRMWARE_EDGE_SEARCH_LIMIT_US,
  type FirmwareCircuitRuntimeSnapshot,
  type FirmwareEdgeCondition,
  type FirmwareSimulationPinTransition
} from "./firmwareSimulation/protocol";

export type PinCaptureExporter = (captureName: string, contents: string, format: "csv" | "vcd") => void;

type Props = {
  snapshot?: Pick<FirmwareCircuitRuntimeSnapshot, "pinTransitions" | "virtualTimeUs" | "edgeRun" | "cycles" | "truncatedPinHistories">;
  onExport?: PinCaptureExporter;
  captureKey?: string;
  running?: boolean;
  onRunToEdge?: (condition: FirmwareEdgeCondition) => void;
};

const pins = [
  ...Array.from({ length: 14 }, (_, index) => `D${index}`),
  ...Array.from({ length: 6 }, (_, index) => `A${index}`),
];
const duration = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const frequency = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 });
const recentEdgeLimit = 25;

function measure(edges: FirmwareSimulationPinTransition[]) {
  let highUs: number | undefined;
  let lowUs: number | undefined;
  let periodUs: number | undefined;
  let dutyCycle: number | undefined;
  let cycleCount = 0;
  let totalPeriodUs = 0;
  let shortestPeriodUs = Infinity;
  let longestPeriodUs = 0;

  edges.forEach((edge, index) => {
    const previous = edges[index - 1];
    if (!previous || previous.value === edge.value || edge.cycle <= previous.cycle) return;
    if (previous.value) highUs = edge.atUs - previous.atUs;
    else lowUs = edge.atUs - previous.atUs;

    const rise = edges[index - 2];
    if (edge.value && rise?.value && rise.cycle < previous.cycle && rise.atUs < previous.atUs && previous.atUs < edge.atUs) {
      periodUs = edge.atUs - rise.atUs;
      dutyCycle = (previous.cycle - rise.cycle) / (edge.cycle - rise.cycle);
      cycleCount += 1;
      totalPeriodUs += periodUs;
      shortestPeriodUs = Math.min(shortestPeriodUs, periodUs);
      longestPeriodUs = Math.max(longestPeriodUs, periodUs);
    }
  });

  return { highUs, lowUs, periodUs, dutyCycle, cycleCount, totalPeriodUs, shortestPeriodUs, longestPeriodUs };
}

function formatTime(us: number) {
  return us >= 1_000 ? `${duration.format(us / 1_000)} ms` : `${duration.format(us)} µs`;
}

const measurementLabels = {
  high: "Last HIGH pulse",
  low: "Last LOW pulse",
  frequency: "Last cycle frequency",
  duty: "Duty cycle",
} as const;
const measurementKeys = ["high", "low", "frequency", "duty"] as const;

function formatMeasurements({ highUs, lowUs, periodUs, dutyCycle }: ReturnType<typeof measure>) {
  return {
    high: highUs === undefined ? undefined : formatTime(highUs),
    low: lowUs === undefined ? undefined : formatTime(lowUs),
    frequency: periodUs === undefined ? undefined : `${frequency.format(1_000_000 / periodUs)} Hz`,
    duty: dutyCycle === undefined ? undefined : percent.format(dutyCycle),
  };
}

function formatCycleStatistics({ cycleCount, totalPeriodUs, shortestPeriodUs, longestPeriodUs }: ReturnType<typeof measure>) {
  return {
    "Complete cycles": duration.format(cycleCount),
    "Mean period": cycleCount ? formatTime(totalPeriodUs / cycleCount) : "—",
    "Shortest period": cycleCount ? formatTime(shortestPeriodUs) : "—",
    "Longest period": cycleCount ? formatTime(longestPeriodUs) : "—",
    "Period variation": cycleCount > 1 ? formatTime(longestPeriodUs - shortestPeriodUs) : "—",
  };
}

type ResponsePair = {
  start: FirmwareSimulationPinTransition;
  response: FirmwareSimulationPinTransition;
  cycles: number;
  us: number;
};

function measureResponseDelay(
  captured: FirmwareSimulationPinTransition[],
  startPin: string,
  responsePin: string,
  startHigh: boolean,
  responseHigh: boolean,
  responseHistoryTruncated: boolean,
) {
  let start: FirmwareSimulationPinTransition | undefined;
  let responseHistoryKnown = !responseHistoryTruncated;
  const pairs: ResponsePair[] = [];
  let shortestUs = Infinity;
  let longestUs = 0;

  for (const edge of captured) {
    if (edge.pin === startPin) {
      // A new start-pin transition ends the previous chance to respond.
      start = responseHistoryKnown && edge.value === startHigh ? edge : undefined;
      continue;
    }
    if (edge.pin !== responsePin) continue;
    responseHistoryKnown = true;
    if (!start || edge.value !== responseHigh) continue;
    const us = edge.atUs - start.atUs;
    pairs.push({ start, response: edge, cycles: edge.cycle - start.cycle, us });
    shortestUs = Math.min(shortestUs, us);
    longestUs = Math.max(longestUs, us);
    start = undefined;
  }
  return { pairs, shortestUs, longestUs };
}

function ResponseDelay({ pin, comparison, captured, responseHistoryTruncated, onExport }: {
  pin: string;
  comparison: string;
  captured: FirmwareSimulationPinTransition[];
  responseHistoryTruncated: boolean;
  onExport?: PinCaptureExporter;
}) {
  const [start, setStart] = useState("rising");
  const [response, setResponse] = useState("rising");
  const delays = measureResponseDelay(captured, pin, comparison, start === "rising",
    response === "rising", responseHistoryTruncated);
  const latest = delays.pairs.at(-1);
  function exportResponseDelays() {
    const columns = "start_pin,start_edge,start_cpu_cycle,start_time_us,response_pin,response_edge,response_cpu_cycle,response_time_us,delay_cpu_cycles,delay_us";
    const rows = delays.pairs.map(pair => [
      pair.start.pin, start, pair.start.cycle, pair.start.atUs,
      pair.response.pin, response, pair.response.cycle, pair.response.atUs, pair.cycles, pair.us
    ].join(","));
    onExport?.(`${pin}-${start}-${comparison}-${response}-response`, [columns, ...rows, ""].join("\n"), "csv");
  }
  return (
    <details className="pin-timing-delay">
      <summary>Response delay</summary>
      <p>From each selected {pin} edge, measure to the first matching {comparison} edge before {pin} changes again.</p>
      <div className="pin-edge-run">
        <label>
          Start edge on {pin}
          <select value={start} onChange={(event) => setStart(event.target.value)}>
            <option value="rising">Rising (HIGH)</option>
            <option value="falling">Falling (LOW)</option>
          </select>
        </label>
        <label>
          Response edge on {comparison}
          <select value={response} onChange={(event) => setResponse(event.target.value)}>
            <option value="rising">Rising (HIGH)</option>
            <option value="falling">Falling (LOW)</option>
          </select>
        </label>
        {onExport && <button type="button" disabled={!latest} onClick={exportResponseDelays}>Export response delays CSV</button>}
      </div>
      <dl className="pin-timing-metrics" aria-label="Response delay measurements">
        <div><dt>Matched pairs</dt><dd>{duration.format(delays.pairs.length)}</dd></div>
        <div><dt>Latest delay</dt><dd>{latest ? `${formatTime(latest.us)} · ${duration.format(latest.cycles)} CPU cycles` : "—"}</dd></div>
        <div><dt>Shortest delay</dt><dd>{latest ? formatTime(delays.shortestUs) : "—"}</dd></div>
        <div><dt>Longest delay</dt><dd>{latest ? formatTime(delays.longestUs) : "—"}</dd></div>
      </dl>
      {!latest && <p>No matching edge pairs in the retained capture.</p>}
    </details>
  );
}

function edgeKey(edge: FirmwareSimulationPinTransition) {
  // Identify the edge by signal and CPU cycle so a capture update can keep the selection.
  return `${edge.pin}:${edge.cycle}:${Number(edge.value)}`;
}

type TimingMarker = { label: "A" | "B"; atUs: number };

function Trace({ pin, edges, start, end, showPin, markers }: {
  pin: string;
  edges: FirmwareSimulationPinTransition[];
  start: number;
  end: number;
  showPin: boolean;
  markers: TimingMarker[];
}) {
  // Retain the last known level before the window. Leave unknown time blank.
  const firstVisible = edges.findIndex((edge) => edge.atUs >= start);
  const boundary = firstVisible === -1 ? edges.length : firstVisible;
  const prior = edges[boundary - 1];
  const visible = edges.slice(boundary).filter((edge) => edge.atUs <= end);
  const segments = prior ? [{ ...prior, atUs: start }, ...visible] : visible;
  const first = segments[0];
  const x = (atUs: number) => (1000 * (atUs - start) / (end - start)).toFixed(4);
  const y = (value: boolean) => value ? 25 : 75;
  const waveform = first
    ? [
      `M ${x(first.atUs)} ${y(first.value)}`,
      ...segments.slice(1).map((edge) => `H ${x(edge.atUs)} V ${y(edge.value)}`),
      "H 1000",
    ].join(" ")
    : "";
  return (
    <div className="pin-timing-trace" data-pin={pin}>
      {showPin && <strong>{pin}</strong>}
      <span>HIGH</span><span>LOW</span>
      <div className="pin-timing-wave">
        {waveform ? (
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
            <path d={waveform} vectorEffect="non-scaling-stroke" />
          </svg>
        ) : <span>No captured level</span>}
        {markers.map(({ label, atUs }) => (
          <b className="pin-timing-marker" key={label} data-marker={label}
            style={{ left: `${100 * (atUs - start) / (end - start)}%` }} />
        ))}
      </div>
    </div>
  );
}

function PinTimingCapture({ pin, comparison, edges, comparisonEdges, captured, end, responseHistoryTruncated, onExport }: {
  pin: string;
  comparison: string;
  edges: FirmwareSimulationPinTransition[];
  comparisonEdges: FirmwareSimulationPinTransition[];
  captured: FirmwareSimulationPinTransition[];
  end: number;
  responseHistoryTruncated: boolean;
  onExport?: PinCaptureExporter;
}) {
  const [selectedA, setSelectedA] = useState("");
  const [selectedB, setSelectedB] = useState("");
  const [zoomToMarkers, setZoomToMarkers] = useState(false);
  const [historyEndKey, setHistoryEndKey] = useState("");
  const reviewingHistory = historyEndKey !== "";
  const retainedEnd = reviewingHistory ? captured.findIndex(edge => edgeKey(edge) === historyEndKey) + 1 : 0;
  const windowEnd = reviewingHistory
    ? retainedEnd || Math.min(recentEdgeLimit, captured.length)
    : captured.length;
  const windowStart = Math.max(0, windowEnd - recentEdgeLimit);
  const windowEdges = captured.slice(windowStart, windowEnd);
  const latestMarkerEdges = comparison
    ? [...edges.slice(-recentEdgeLimit), ...comparisonEdges.slice(-recentEdgeLimit)]
      .sort((left, right) => left.sequence - right.sequence)
    : windowEdges;
  const markerOptions = new Map((reviewingHistory ? windowEdges : latestMarkerEdges).map(edge => [edgeKey(edge), edge]));
  for (const key of [selectedA, selectedB]) {
    if (!key || markerOptions.has(key)) continue;
    const edge = captured.find(candidate => edgeKey(candidate) === key);
    if (edge) markerOptions.set(key, edge);
  }
  const edgeRows = reviewingHistory ? [...windowEdges].reverse()
    : comparison ? [...edges.slice(-4), ...comparisonEdges.slice(-4)].sort((left, right) => right.sequence - left.sequence)
      : captured.slice(-8).reverse();
  const windowStartUs = windowEdges[0]?.atUs ?? 0;
  const lastEdgeUs = windowEdges.at(-1)?.atUs ?? windowStartUs;
  const windowEndUs = reviewingHistory
    ? lastEdgeUs > windowStartUs ? lastEdgeUs : captured[windowEnd]?.atUs ?? end
    : end;
  const pointA = markerOptions.get(selectedA);
  const pointB = markerOptions.get(selectedB);
  const interval = pointA && pointB ? {
    first: Math.min(pointA.atUs, pointB.atUs),
    last: Math.max(pointA.atUs, pointB.atUs),
    cycles: Math.abs(pointB.cycle - pointA.cycle)
  } : undefined;
  const zoomed = zoomToMarkers && interval && interval.first < interval.last;
  const padding = zoomed ? (interval.last - interval.first) * 0.15 : 0;
  const chartStart = zoomed ? Math.max(captured[0]?.atUs ?? 0, interval.first - padding) : windowStartUs;
  const chartEnd = zoomed ? Math.min(end, interval.last + padding) : windowEndUs;
  const markers: TimingMarker[] = [];
  if (pointA) markers.push({ label: "A", atUs: pointA.atUs });
  if (pointB) markers.push({ label: "B", atUs: pointB.atUs });
  const visibleMarkers = markers.filter(({ atUs }) => atUs >= chartStart && atUs <= chartEnd);
  const primaryTiming = measure(edges);
  const comparedTiming = comparison ? measure(comparisonEdges) : undefined;
  const measurements = formatMeasurements(primaryTiming);
  const comparedMeasurements = comparedTiming ? formatMeasurements(comparedTiming) : undefined;
  const cycleStatistics = formatCycleStatistics(primaryTiming);
  const comparedStatistics = comparedTiming ? formatCycleStatistics(comparedTiming) : undefined;

  function showWindow(nextEnd: number) {
    setHistoryEndKey(nextEnd >= captured.length ? "" : edgeKey(captured[nextEnd - 1]!));
    setZoomToMarkers(false);
  }

  return (
    <>
      {comparedMeasurements ? (
        <table className="pin-timing-comparison">
          <caption>Pin measurements</caption>
          <thead>
            <tr><th scope="col">Measurement</th><th scope="col">{pin}</th><th scope="col">{comparison}</th></tr>
          </thead>
          <tbody>
            {measurementKeys.map((key) => (
              <tr key={key}>
                <th scope="row">{measurementLabels[key]}</th>
                <td>{measurements[key] ?? "—"}</td>
                <td>{comparedMeasurements[key] ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <dl className="pin-timing-metrics">
          {measurementKeys.map((key) => (
            <div key={key}><dt>{measurementLabels[key]}</dt><dd>{measurements[key] ?? "—"}</dd></div>
          ))}
        </dl>
      )}
      {(!measurements.duty || (comparedMeasurements && !comparedMeasurements.duty)) &&
        <p>Duty cycle needs two rising edges with a falling edge between them.</p>}
      <details>
        <summary>Cycle statistics</summary>
        <table className="pin-timing-comparison">
          <caption>Complete rising-to-rising cycles in the retained capture</caption>
          <thead>
            <tr><th scope="col">Measurement</th><th scope="col">{pin}</th>{comparison && <th scope="col">{comparison}</th>}</tr>
          </thead>
          <tbody>
            {(Object.keys(cycleStatistics) as Array<keyof typeof cycleStatistics>).map((key) => (
              <tr key={key}>
                <th scope="row">{key}</th>
                <td>{cycleStatistics[key]}</td>
                {comparedStatistics && <td>{comparedStatistics[key]}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        <p>Period variation is the longest period minus the shortest. It needs at least two complete cycles.</p>
      </details>
      <fieldset className="pin-timing-markers">
        <legend>Measure between edges</legend>
        <div>
          {(["A", "B"] as const).map((label) => {
            const current = label === "A" ? selectedA : selectedB;
            const other = label === "A" ? selectedB : selectedA;
            const update = label === "A" ? setSelectedA : setSelectedB;
            return (
              <label key={label}>
                Marker {label}
                <select value={markerOptions.has(current) ? current : ""} onChange={(event) => update(event.target.value)}>
                  <option value="">Choose an edge</option>
                  {Array.from(markerOptions, ([key, edge]) => (
                    <option key={key} value={key} disabled={key === other}>
                      {edge.pin} {edge.value ? "HIGH" : "LOW"} · {formatTime(edge.atUs)}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <output aria-label="Elapsed time">
            {interval
              ? `${formatTime(interval.last - interval.first)} · ${duration.format(interval.cycles)} CPU cycles`
              : "Choose two edges to measure elapsed time."}
          </output>
          <button type="button" disabled={!interval || interval.first === interval.last} aria-pressed={Boolean(zoomed)}
            onClick={() => setZoomToMarkers(!zoomToMarkers)}>
            Zoom to markers
          </button>
        </div>
        {visibleMarkers.length < markers.length && (
          <p>Some markers are outside the current waveform. Select two edges, then choose Zoom to markers.</p>
        )}
      </fieldset>
      {captured.length > recentEdgeLimit && (
        <div className="pin-edge-run pin-timing-history" role="group" aria-label="Waveform history">
          <button type="button" aria-disabled={windowStart === 0} onClick={() => {
            if (windowStart > 0) showWindow(recentEdgeLimit);
          }}>Oldest edges</button>
          <button type="button" aria-disabled={windowStart === 0} onClick={() => {
            if (windowStart > 0) showWindow(windowStart);
          }}>Earlier edges</button>
          <button type="button" aria-disabled={!reviewingHistory} onClick={() => {
            if (reviewingHistory) showWindow(windowEnd + recentEdgeLimit);
          }}>Later edges</button>
          <button type="button" aria-disabled={!reviewingHistory} onClick={() => {
            if (reviewingHistory) showWindow(captured.length);
          }}>Latest edges</button>
          <p>{zoomed ? "Zoomed to markers" : `Edges ${duration.format(windowStart + 1)}–${duration.format(windowEnd)} of ${duration.format(captured.length)} retained`}</p>
        </div>
      )}
      {chartEnd > chartStart && (
        <div className="pin-timing-chart" aria-hidden="true">
          <Trace pin={pin} edges={edges} start={chartStart} end={chartEnd} showPin={Boolean(comparison)} markers={visibleMarkers} />
          {comparison && <Trace pin={comparison} edges={comparisonEdges} start={chartStart} end={chartEnd} showPin markers={visibleMarkers} />}
          <div className="pin-timing-axis"><span>{formatTime(chartStart)}</span><span>{formatTime(chartEnd)}</span></div>
        </div>
      )}
      {comparison && <ResponseDelay pin={pin} comparison={comparison} captured={captured}
        responseHistoryTruncated={responseHistoryTruncated} onExport={onExport} />}
      <details>
        <summary>{reviewingHistory ? "Earlier edges in view" : "Recent edges"} · {captured.length} retained</summary>
        <table className="pin-timing-edges">
          <caption>{reviewingHistory ? `Transitions ${windowStart + 1}–${windowEnd}` : `Latest ${edgeRows.length} transitions`} on {pin}{comparison && ` and ${comparison}`}</caption>
          <thead><tr><th scope="col">Virtual time</th>{comparison && <th scope="col">Pin</th>}<th scope="col">Level</th></tr></thead>
          <tbody>
            {edgeRows.map((edge) => (
              <tr key={edge.sequence}><td>{duration.format(edge.atUs)} µs</td>{comparison && <td>{edge.pin}</td>}<td>{edge.value ? "HIGH" : "LOW"}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

export function PinTimingPanel({ snapshot, onExport, captureKey, running, onRunToEdge }: Props) {
  const [pin, setPin] = useState("D13");
  const [comparison, setComparison] = useState("");
  const [selectedTriggerPin, setSelectedTriggerPin] = useState("");
  const [triggerLevel, setTriggerLevel] = useState("high");
  const triggerPin = comparison && selectedTriggerPin === comparison ? comparison : pin;
  const transitions = snapshot?.pinTransitions ?? [];
  const activePins = new Set(transitions.map((edge) => edge.pin));
  const edges = transitions.filter((edge) => edge.pin === pin);
  const comparisonEdges = transitions.filter((edge) => edge.pin === comparison);
  const captured = comparison
    ? transitions.filter((edge) => edge.pin === pin || edge.pin === comparison)
    : edges;
  const end = Math.max(snapshot?.virtualTimeUs ?? 0, captured.at(-1)?.atUs ?? 0);
  const truncated = snapshot?.truncatedPinHistories?.filter((entry) => entry === pin || entry === comparison);
  const exportName = comparison ? `${pin}-${comparison}` : pin;

  function exportCsv() {
    const rows = captured.map(({ pin, cycle, atUs, value }) => `${pin},${cycle},${atUs},${Number(value)}`);
    onExport?.(exportName, ["pin,cpu_cycle,time_us,level", ...rows, ""].join("\n"), "csv");
  }

  function exportVcd() {
    if (!snapshot) return;
    const signals = comparison ? [pin, comparison] as const : [pin] as const;
    onExport?.(exportName, createPinCaptureVcd(signals, captured, snapshot.cycles), "vcd");
  }

  function pinOptions(exclude = "") {
    return pins.filter((option) => option !== exclude).map((option) => (
      <option key={option} value={option}>
        {option}{option === "D13" ? " · Built-in LED" : ""}{activePins.has(option) ? " · Activity" : ""}
      </option>
    ));
  }

  return (
    <section className="pin-timing" aria-labelledby="pin-timing-title">
      <header className="pin-timing-header">
        <div>
          <h3 id="pin-timing-title">Pin timing</h3>
          <p>Digital transitions from the compiled Uno simulation. No probe wiring required.</p>
        </div>
        <label>
          Uno pin
          <select value={pin} onChange={(event) => {
            const nextPin = event.target.value;
            const nextComparison = nextPin === comparison ? pin : comparison;
            if (selectedTriggerPin !== nextPin && selectedTriggerPin !== nextComparison) setSelectedTriggerPin("");
            setComparison(nextComparison);
            setPin(nextPin);
          }}>
            {pinOptions()}
          </select>
        </label>
        <label>
          Compare with
          <select value={comparison} onChange={(event) => {
            const nextComparison = event.target.value;
            if (!nextComparison || (selectedTriggerPin !== pin && selectedTriggerPin !== nextComparison)) {
              setSelectedTriggerPin("");
            }
            setComparison(nextComparison);
          }}>
            <option value="">None</option>
            {pinOptions(pin)}
          </select>
        </label>
        {onExport && (
          <div className="pin-timing-export">
            <button type="button" onClick={exportCsv} disabled={!captured.length}>
              {comparison ? "Export both pins CSV" : "Export pin CSV"}
            </button>
            <button type="button" onClick={exportVcd} disabled={!captured.length}>Export VCD</button>
          </div>
        )}
      </header>
      {onRunToEdge && snapshot && (
        <div className="pin-edge-run">
          {comparison && (
            <label>
              Trigger pin
              <select value={triggerPin} onChange={(event) => setSelectedTriggerPin(event.target.value)} disabled={running}>
                <option value={pin}>{pin}</option>
                <option value={comparison}>{comparison}</option>
              </select>
            </label>
          )}
          <label>
            Stop on
            <select value={triggerLevel} onChange={(event) => setTriggerLevel(event.target.value)} disabled={running}>
              <option value="high">Rising edge (HIGH)</option>
              <option value="low">Falling edge (LOW)</option>
            </select>
          </label>
          <button type="button" disabled={running} onClick={() => onRunToEdge({ pin: triggerPin, value: triggerLevel === "high" })}>
            Run to edge
          </button>
          <output aria-label="Edge search result">
            {snapshot.edgeRun?.status === "matched"
              ? `Paused on ${snapshot.edgeRun.pin} ${snapshot.edgeRun.value ? "HIGH" : "LOW"} at ${formatTime(snapshot.edgeRun.atUs)}.`
              : snapshot.edgeRun?.status === "waiting"
                ? `Waiting for ${snapshot.edgeRun.pin} ${snapshot.edgeRun.value ? "HIGH" : "LOW"}.`
                : snapshot.edgeRun?.status === "timeout"
                  ? `No matching edge on ${snapshot.edgeRun.pin} in ${FIRMWARE_EDGE_SEARCH_LIMIT_US / 1_000_000} simulated seconds.`
                  : `Searches ${triggerPin} for up to ${FIRMWARE_EDGE_SEARCH_LIMIT_US / 1_000_000} simulated seconds.`}
          </output>
        </div>
      )}
      {snapshot && <p className="pin-timing-retention">Only recent transitions are retained. Reset clears the previous run.</p>}
      {Boolean(truncated?.length) && <p className="pin-timing-retention">Older transitions were discarded on {truncated?.join(", ")}.</p>}
      {captured.length ? (
        <PinTimingCapture
          key={`${captureKey ?? ""}:${pin}:${comparison}`}
          pin={pin}
          comparison={comparison}
          edges={edges}
          comparisonEdges={comparisonEdges}
          captured={captured}
          end={end}
          responseHistoryTruncated={truncated?.includes(comparison) ?? false}
          onExport={onExport}
        />
      ) : (
        <p className="pin-timing-empty">
          {snapshot ? `No digital transitions captured on ${pin}${comparison ? ` or ${comparison}` : ""}. Run or step firmware that changes this pin.` : "Prepare compiled firmware to start capturing pin activity."}
        </p>
      )}
    </section>
  );
}
