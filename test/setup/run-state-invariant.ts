import { expect } from "vitest";
import { RunStore } from "../../src/engine/run-store.js";
import { keepState, type RunRecord } from "../../src/engine/runs.js";

// Every Run record a test saves must be the fold of its own events (ADR 0012): refolding a copy changes nothing.
// An instrument on the record store, not a test of it, so it alone may reach past the engine's public entry.
const save = RunStore.prototype.save;
RunStore.prototype.save = function (record: RunRecord) {
  const refolded = structuredClone(record);
  keepState(refolded);
  expect(record, "a saved Run record is the fold of its events").toEqual(refolded);
  return save.call(this, record);
};
