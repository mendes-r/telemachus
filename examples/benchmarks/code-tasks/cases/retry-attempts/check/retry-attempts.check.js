import test from "node:test";
import assert from "node:assert/strict";
import { retry } from "../src/retry.js";

test("returns the first result without trying again", async () => {
  const seen = [];
  const result = await retry(async (attempt) => {
    seen.push(attempt);
    return "ok";
  });
  assert.equal(result, "ok");
  assert.deepEqual(seen, [1]);
});

test("tries again after a failure, with the attempt number from 1", async () => {
  const seen = [];
  const result = await retry(async (attempt) => {
    seen.push(attempt);
    if (attempt < 3) throw new Error(`fail ${attempt}`);
    return "ok";
  });
  assert.equal(result, "ok");
  assert.deepEqual(seen, [1, 2, 3]);
});

test("rejects with the last error after the last attempt", async () => {
  let calls = 0;
  await assert.rejects(
    retry(
      async () => {
        calls++;
        throw new Error(`fail ${calls}`);
      },
      { attempts: 2 },
    ),
    { message: "fail 2" },
  );
  assert.equal(calls, 2);
});

test("makes three attempts by default", async () => {
  let calls = 0;
  await assert.rejects(
    retry(async () => {
      calls++;
      throw new Error("no");
    }),
  );
  assert.equal(calls, 3);
});
