import test from "node:test";
import assert from "node:assert/strict";
import { parseLine } from "../src/csv.js";

test("plain fields", () => {
  assert.deepEqual(parseLine("a,b,c"), ["a", "b", "c"]);
});

test("a quoted field keeps its commas", () => {
  assert.deepEqual(parseLine('a,"b,c",d'), ["a", "b,c", "d"]);
});

test("a doubled quote inside quotes is one quote", () => {
  assert.deepEqual(parseLine('say,"he said ""hi"""'), ["say", 'he said "hi"']);
});

test("empty fields stay", () => {
  assert.deepEqual(parseLine("a,,c"), ["a", "", "c"]);
  assert.deepEqual(parseLine("a,"), ["a", ""]);
  assert.deepEqual(parseLine(""), [""]);
});
