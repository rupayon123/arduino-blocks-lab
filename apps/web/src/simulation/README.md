# Deterministic simulation boundary

`createSimulationRuntimeClient(config)` is the web app entry point. It starts the
bundled module worker when available and falls back to the same protocol host on
the main thread when worker construction or startup fails. The returned client
always uses an asynchronous API, so web and future native shells share one
control contract.

The scheduler never reads wall-clock time. A UI timer may call `run()` once and
then `advance(realDeltaUs)` with explicit deltas. Speed is an exact permille
multiplier over those deltas. Inputs are queued by virtual microsecond and then
by insertion sequence. `step()` advances one behavioral operation and one
millisecond. `reset()` returns to a cold, ready state: it rewinds virtual time,
clears program outputs, queued inputs, and serial output, and preserves only the
component pin metadata configured by the project. The diagnostic trace records
the reset boundary even though the new run starts again at virtual time zero.

Every snapshot includes pin, component, and timestamped serial state along with
backend capability and fidelity metadata. `getTrace()` returns a seeded,
hash-chained replay trace. The behavioral backend deliberately reports compiled
firmware, interrupts, and electrical physics as unsupported; those belong to the
separate AVR firmware adapter.

The `useSimulationRuntime` hook serializes UI commands, drives fixed-delta ticks,
and uses `toCircuitRuntimeSnapshot()` to feed the current circuit UI and project
storage. It pauses before background saves and disposes the client when a project
runtime is replaced or the App unmounts.
