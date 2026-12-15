import test from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slugify.js";

test("lower-cases and joins words with a dash", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
});

test("a run of other characters becomes one dash, and none is left at the ends", () => {
  assert.equal(slugify("  Cafe   au --- lait  "), "cafe-au-lait");
  assert.equal(slugify("A_b-c"), "a-b-c");
});

test("accents are dropped", () => {
  assert.equal(slugify("Caf\u00e9 cr\u00e8me"), "cafe-creme");
  assert.equal(slugify("\u00dcn\u00efc\u00f6d\u00e9 2024"), "unicode-2024");
});

test("text with nothing to keep gives an empty slug", () => {
  assert.equal(slugify(""), "");
  assert.equal(slugify("---"), "");
  assert.equal(slugify("!?"), "");
});
