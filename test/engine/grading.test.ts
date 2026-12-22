import { describe, expect, it } from "vitest";
import type { Grader } from "../../src/engine/index.js";
import { gradeResult, type FinishedResult, type Judging } from "../../src/engine/grading.js";
import { FakeHost } from "../support/fake-host.js";

type Vote = "pass" | "fail" | "broken" | "limit" | number;

/** One call of a judge. */
const answering = (vote: Vote) => {
  if (vote === "broken") throw new Error("503 overloaded");
  if (vote === "limit") return new FakeHost([{ limit: { reason: "Weekly limit" } }]);
  const args = { reasoning: `Because ${vote}.`, ...(typeof vote === "number" ? { score: vote } : { verdict: vote }) };
  return new FakeHost([{ calls: [{ name: "extract", args }] }]);
};

const left: FinishedResult = {
  directory: "/nowhere",
  hidden: [],
  shell: "",
  events: [{ type: "step-output", step: "write", output: "42 it is" }],
  diff: async () => "+42",
  changes: async () => [{ path: "answer.txt", status: "added", size: 2, content: Buffer.from("42") }],
};

const rubric = (scale: "pass-fail" | "score" = "pass-fail"): Grader => ({ type: "judge", scale, rubric: "It is 42." });

/** Judges that answer these votes in turn, each call costing 1 USD, or nothing known when `priced` is false. */
function judging(
  votes: Record<string, Vote[]>,
  { priced = true, ...more }: Partial<Judging> & { priced?: boolean } = {},
) {
  return {
    catalog: {
      adapterFor: ({ model }) => answering(votes[model]!.shift()!),
      costOf: () => ({ costUsd: priced ? 1 : 0, estimatedCostUsd: 0, credits: 0 }),
      countsInUsd: () => priced,
    },
    judges: Object.keys(votes).map((name) => ({ profile: name, provider: "claude-code", model: name })),
    ...more,
  } satisfies Judging;
}

describe("a Judge Grader", () => {
  it("shows a judge what was left, and gives its grade and reasoning", async () => {
    const graded = await gradeResult(rubric(), left, judging({ Ann: ["pass"] }));

    expect(graded).toMatchObject({ grade: 1, said: "Because pass." });
    expect(graded.judged!.shown).toContain("It is 42.");
    expect(graded.judged!.shown).toContain("+42");
    expect(graded.judged!.shown).toContain("42 it is");
  });

  it("grades by the majority of a panel, a tie being a fail, and keeps what each member said", async () => {
    const won = await gradeResult(rubric(), left, judging({ Ann: ["pass"], Otto: ["pass"], Zoe: ["fail"] }));
    expect(won).toMatchObject({ grade: 1, said: "Ann: Because pass.\n\nOtto: Because pass.\n\nZoe: Because fail." });
    expect(won.judged!.judgements.map((j) => j.grade)).toEqual([1, 1, 0]);

    const tied = judging({ Ann: ["pass"], Otto: ["pass"], Zoe: ["fail"], Cleo: ["fail"] });
    expect((await gradeResult(rubric(), left, tied)).grade).toBe(0);
  });

  it("grades a score by the mean, the same whichever member gave which", async () => {
    const one = await gradeResult(rubric("score"), left, judging({ Ann: [0.1], Otto: [0.2], Zoe: [0.3] }));
    const other = await gradeResult(rubric("score"), left, judging({ Ann: [0.3], Otto: [0.2], Zoe: [0.1] }));
    expect([one.grade, other.grade]).toEqual([0.2, 0.2]);
  });

  it("asks a judge that fails once more, and counts what both calls spent", async () => {
    const graded = await gradeResult(rubric(), left, judging({ Ann: ["broken", "pass"] }));
    expect(graded).toMatchObject({ grade: 1, judged: { judgements: [{ cost: { costUsd: 2 } }] } });
  });

  it("gives no grade when a member can't be asked, says which, and keeps what the others said", async () => {
    const graded = await gradeResult(
      rubric(),
      left,
      judging({ Ann: ["pass"], Otto: ["broken", "broken"], Zoe: ["pass"] }),
    );
    expect(graded.grade).toBeUndefined();
    expect(graded.unjudged).toMatch(/^Judge "Otto": .*503 overloaded/);
    expect(graded.judged!.judgements.map((j) => j.grade)).toEqual([1, undefined, 1]);
  });

  it("does not ask a failed judge again while Telemachus is closing", async () => {
    const graded = await gradeResult(rubric(), left, judging({ Ann: ["broken", "pass"] }, { closing: () => true }));
    expect(graded.grade).toBeUndefined();
  });

  it("leaves out a cost that is not known, rather than saying it was nothing", async () => {
    const graded = await gradeResult(rubric(), left, judging({ Ann: ["pass"] }, { priced: false }));
    expect(graded.judged!.judgements[0]).not.toHaveProperty("cost");
  });

  it("asks again after a subscription limit only when it was waited out", async () => {
    const stopped = await gradeResult(rubric(), left, judging({ Ann: ["limit", "pass"] }));
    expect(stopped.unjudged).toBe("Stopped at a subscription limit: Weekly limit");

    const waited: string[] = [];
    const waitOut = async ({ reason }: { reason: string }) => waited.push(reason) > 0;
    const graded = await gradeResult(rubric(), left, judging({ Ann: ["limit", "pass"] }, { waitOut }));
    expect(graded.grade).toBe(1);
    expect(waited).toEqual(["Weekly limit"]);
  });
});

it("asks no judge and reads no change for a Grader that reads the Output", async () => {
  const unread = async () => {
    throw new Error("read");
  };
  const events: FinishedResult["events"] = [{ type: "step-output", step: "write", output: '{"n":42}' }];
  const grader: Grader = { type: "output-field", field: "n", equals: 42 };

  const graded = await gradeResult(grader, { ...left, events, diff: unread, changes: unread }, judging({}));

  expect(graded.grade).toBe(1);
  expect(graded.judged).toBeUndefined();
});
