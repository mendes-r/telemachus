import test from "node:test";
import assert from "node:assert/strict";
import { chunk, groupBy } from "../src/collections.js";

test("groups items by key, keeping their order", () => {
  const groups = groupBy([1, 2, 3, 4, 5], (n) => (n % 2 ? "odd" : "even"));
  assert.ok(groups instanceof Map);
  assert.deepEqual(
    [...groups],
    [
      ["odd", [1, 3, 5]],
      ["even", [2, 4]],
    ],
  );
});

test("keys come in the order they are first seen", () => {
  const groups = groupBy(["b", "a", "b", "c"], (s) => s);
  assert.deepEqual([...groups.keys()], ["b", "a", "c"]);
});

test("keyFn is given the item and its index", () => {
  const groups = groupBy(["x", "y", "z", "w"], (_, index) => index % 2);
  assert.deepEqual(
    [...groups],
    [
      [0, ["x", "z"]],
      [1, ["y", "w"]],
    ],
  );
});

test("no items, no groups", () => {
  assert.equal(groupBy([], (x) => x).size, 0);
});

test("chunk still works", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});
