import test from "node:test";
import assert from "node:assert/strict";
import { paginate } from "../src/paginate.js";

const items = [1, 2, 3, 4, 5, 6, 7];

test("page 1 holds the first items", () => {
  assert.deepEqual(paginate(items, 1, 3), [1, 2, 3]);
});

test("later pages follow, and the last may be short", () => {
  assert.deepEqual(paginate(items, 2, 3), [4, 5, 6]);
  assert.deepEqual(paginate(items, 3, 3), [7]);
});

test("a page past the end is empty", () => {
  assert.deepEqual(paginate(items, 4, 3), []);
});

test("a page or size that is not a whole number from 1 up throws a RangeError", () => {
  for (const [page, size] of [
    [0, 3],
    [-1, 3],
    [1, 0],
    [1.5, 3],
    [1, 2.5],
  ]) {
    assert.throws(() => paginate(items, page, size), RangeError);
  }
});
