import { expect, it } from "vitest";
import type { RetrospectiveChange, RunRetrospectives } from "../../src/engine/index.js";
import { followRetrospectives } from "../../src/ui/retrospective-follower.js";

/** Lets what was fetched arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const at = (reports: string[], latest?: { id: string; state: string; turns: number }) =>
  ({ reports: reports.map((id) => ({ id })), ...(latest ? { latest } : {}) }) as unknown as RunRetrospectives;
const making = (id: string, turns: number) => ({ id, state: "running", turns });

/** Follows Run `r` on a server the test drives. Each fetch is answered by hand, in the order asked. */
function follow() {
  const fetches: ((state: RunRetrospectives | Error) => void)[] = [];
  const seen: RunRetrospectives[] = [];
  let hear!: (change: RetrospectiveChange) => void;
  let opens!: () => void;
  const stop = followRetrospectives(
    {
      list: () =>
        new Promise((resolve, reject) =>
          fetches.push((state) => (state instanceof Error ? reject(state) : resolve(state))),
        ),
      subscribe(listener, onOpen) {
        hear = listener;
        opens = onOpen!;
        return () => {};
      },
    },
    "r",
    (state) => seen.push(state),
  );
  return {
    seen,
    stop,
    asked: () => fetches.length,
    opens: () => opens(),
    says: (turned?: object, runId = "r") =>
      hear({ runId, ...(turned ? { making: turned } : {}) } as RetrospectiveChange),
    async answers(nth: number, state: RunRetrospectives | Error) {
      fetches[nth]!(state);
      await settle();
    },
  };
}

it("fetches how it stands once the stream is open, and again when it changed, but not for a Turn", async () => {
  const run = follow();
  run.opens();
  await run.answers(0, at(["a"]));
  run.says(making("b", 0));
  run.says(making("b", 1));
  expect(run.asked()).toBe(1);
  expect(run.seen).toEqual([at(["a"]), at(["a"], making("b", 0)), at(["a"], making("b", 1))]);
  run.says();
  await run.answers(1, at(["b", "a"]));
  expect(run.seen.at(-1)).toEqual(at(["b", "a"]));
});

it("passes over what is said of other Runs", async () => {
  const run = follow();
  run.opens();
  await run.answers(0, at([]));
  run.says(making("x", 1), "other");
  run.says(undefined, "other");
  expect(run.asked()).toBe(1);
  expect(run.seen).toHaveLength(1);
});

it("fetches again when the stream was cut, so an end meanwhile is not missed", async () => {
  const run = follow();
  run.opens();
  await run.answers(0, at([], making("b", 3)));
  run.opens();
  await run.answers(1, at(["b"]));
  expect(run.seen.at(-1)).toEqual(at(["b"]));
});

it("drops a fetch that a change overtook, also when it failed", async () => {
  for (const first of [at([], making("b", 3)), new Error("cut off")]) {
    const run = follow();
    run.opens();
    run.says();
    expect(run.asked()).toBe(1);
    await run.answers(0, first);
    expect(run.seen).toEqual([]);
    await run.answers(1, at(["b"]));
    expect(run.seen).toEqual([at(["b"])]);
  }
});

it("says nothing any more once it is stopped", async () => {
  const run = follow();
  run.opens();
  run.stop();
  await run.answers(0, at(["a"]));
  expect(run.seen).toEqual([]);
});
