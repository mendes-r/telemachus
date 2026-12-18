import { describe, expect, it } from "vitest";
import type {
  BenchmarkRunRecord,
  Comparison,
  Guardrail,
  Performance,
  TrialRecord,
  Verdict,
  Wins,
} from "../../src/engine/index.js";
import { emptyMeasure, type Measure } from "../../src/engine/measurements.js";
import {
  calibrationLines,
  chipOf,
  estimateOf,
  estimateOfSetup,
  guardrailsOf,
  headlineOf,
  judgementsOf,
  judgingOf,
  measuredAs,
  labelledSoFar,
  marginOf,
  notesOf,
  panelGradeOf,
  pauseOf,
  progressOf,
  reliabilityOf,
  setupOf,
  splitsOf,
  stripsOf,
} from "../../src/ui/benchmark-report-model.js";
import { when } from "../../src/ui/format.js";

const trial = (more: Partial<TrialRecord> = {}): TrialRecord => ({
  case: "a",
  side: "baseline",
  number: 1,
  status: "graded",
  grade: 1,
  ...more,
});

const run = (more: Partial<BenchmarkRunRecord> = {}): BenchmarkRunRecord => ({
  id: "r",
  benchmark: "answers",
  benchmarkCommit: "c",
  baseline: { workflowId: "writer", version: "v1" },
  candidate: { workflowId: "writer", version: "v2" },
  k: 5,
  margin: 0.1,
  verdictBy: "wins",
  concurrency: 2,
  keepTrialRepositories: false,
  status: "finished",
  startedAt: "2026-12-14T10:00:00.000Z",
  pid: 1,
  trials: [trial(), trial({ side: "candidate" })],
  ...more,
});

const wins: Wins = {
  pairs: 60,
  won: 0.3,
  lost: 0.1,
  tied: 0.6,
  score: 0.2,
  interval: [0.0401, 0.3599],
  pValue: 0.0312,
};

const comparison = (more: Partial<Comparison> = {}): Comparison => ({
  cases: 12,
  wins,
  baseline: 0.55,
  candidate: 0.7,
  difference: 0.15,
  interval: [0.0401, 0.2599],
  verdict: "better",
  detectable: 0.23,
  ...more,
});

describe("the headline", () => {
  it("states how often each side wins, the net of them with its interval, and the verdict", () => {
    expect(headlineOf(run({ comparison: comparison() }))).toEqual({
      verdict: "better",
      label: "Better",
      detail: "The candidate is better than the baseline by more than the Margin of 10 pairs in 100.",
      figures: [
        { name: "Candidate wins", value: "30%" },
        { name: "Baseline wins", value: "10%" },
        { name: "Ties", value: "60%" },
        { name: "Net, in pairs out of 100", value: "+20" },
      ],
      notes: [
        "95% interval of the net: +4 to +36 pairs out of 100, from 60 pairs of Trials on the same Benchmark Case.",
        "Sign-flip permutation test: p = 0.031.",
        "Mean grade: baseline 55%, candidate 70%, paired difference +15 points (95% interval +4 to +26 points).",
      ],
    });
  });

  it("words each verdict", () => {
    const said = (more: Partial<Comparison>) => {
      const { label, detail } = headlineOf(run({ comparison: comparison(more) }))!;
      return [label, detail];
    };
    expect(said({ verdict: "better-within-margin" })).toEqual([
      "Better, but not by the margin",
      "The candidate is better than the baseline, but not proven to be by the Margin of 10 pairs in 100.",
    ]);
    expect(said({ verdict: "worse" })).toEqual(["Worse", "The candidate is worse than the baseline."]);
    const unsure = { ...wins, pValue: 0.5 };
    expect(said({ verdict: "no-meaningful-difference", wins: unsure })).toEqual([
      "No meaningful difference",
      "Any difference is within the Margin of 10 pairs in 100 either way.",
    ]);
    expect(said({ verdict: "cant-tell", casesNeeded: 42, wins: unsure })).toEqual([
      "Can't tell",
      "About 42 Benchmark Cases (30 more) would likely settle it.",
    ]);
  });

  it("warns when the permutation test and the interval disagree", () => {
    const detail = (verdict: Verdict, pValue: number, cases = 12) =>
      headlineOf(run({ comparison: comparison({ verdict, cases, wins: { ...wins, pValue } }) }))!.detail;

    expect(detail("better", 0.25)).toContain(
      "The sign-flip permutation test does not confirm it (p = 0.25): treat this verdict with caution.",
    );
    expect(detail("worse", 0.0625, 5)).toContain(
      "(p = 0.063): treat this verdict with caution. It takes at least 6 Benchmark Cases to confirm a difference.",
    );
    expect(detail("no-meaningful-difference", 0.0001)).toContain(
      "The sign-flip permutation test does find a difference (p < 0.001), though the interval does not.",
    );
    expect(detail("better", 0.05)).not.toContain("permutation");
    expect(detail("cant-tell", 0.25)).not.toContain("permutation");
  });

  it("says what is missing when there is no interval or nothing to compare", () => {
    const single: Wins = { pairs: 5, won: 0, lost: 0.2, tied: 0.8, score: -0.2 };
    const one = headlineOf(
      run({ comparison: comparison({ cases: 1, interval: undefined, wins: single, verdict: "cant-tell" }) }),
    )!;
    expect(one.detail).toBe("At least 2 Benchmark Cases graded on both sides are needed.");
    expect(one.figures.at(-1)).toEqual({ name: "Net, in pairs out of 100", value: "-20" });
    expect(one.notes).toEqual(["Mean grade: baseline 55%, candidate 70%, paired difference +15 points."]);

    const none = headlineOf(
      run({ comparison: { cases: 0, verdict: "cant-tell", detectable: 0.3 } satisfies Comparison }),
    )!;
    expect([none.figures, none.notes]).toEqual([[], []]);
  });

  it("keeps the mean-grade verdict of a Benchmark Run recorded before the win score", () => {
    const old = run({ verdictBy: undefined, margin: 0.05, comparison: comparison({ wins: undefined }) });

    expect(headlineOf(old)).toEqual({
      verdict: "better",
      label: "Better",
      detail: "The candidate is better than the baseline by more than the 5-point margin.",
      figures: [
        { name: "Baseline mean grade", value: "55%" },
        { name: "Candidate mean grade", value: "70%" },
        { name: "Paired difference", value: "+15 points" },
      ],
      notes: ["95% interval +4 to +26 points"],
    });
    expect(chipOf(old)).toEqual({ status: "better", label: "Better" });
    expect(marginOf(old)).toBe("margin 5 points");
    expect(marginOf(run())).toBe("Margin 10 pairs in 100");
  });

  it("is absent until the Benchmark Run has a comparison", () => {
    expect(headlineOf(run({ status: "running" }))).toBeUndefined();
  });
});

it("counts the Trials done, running and waiting", () => {
  const trials = [
    trial(),
    trial({ status: "ungraded" }),
    trial({ status: "running" }),
    trial({ status: "waiting" }),
    trial({ status: "waiting" }),
  ];

  expect(progressOf(run({ trials }))).toBe("2 of 5 Trials done · 1 running · 2 waiting");
  expect(progressOf(run())).toBe("2 of 2 Trials done");
});

it("shows the verdict in history, or how far a Benchmark Run got", () => {
  expect(chipOf(run({ comparison: comparison() }))).toEqual({
    status: "better",
    label: "Better (+20 pairs in 100)",
  });
  expect(chipOf(run({ status: "running" }))).toEqual({ status: "running", label: "Running" });
  expect(chipOf(run({ status: "failed" }))).toEqual({ status: "failed", label: "Failed" });
});

it("always notes how Trials differ from Runs, and names what weakens the verdict", () => {
  const unattended = [
    "Operator Questions in Trials were answered by the Simulated Operator, not a person.",
    "Approval Guards were approved automatically.",
    "Trials had no git history.",
  ];
  expect(notesOf(run({ trials: [trial({ grade: 0 }), trial({ side: "candidate" })] }))).toEqual(unattended);

  const notes = notesOf(
    run({
      suspect: ["a", "b"],
      unreferenced: ["c"],
      trials: [trial({ status: "ungraded", errorKind: "infrastructure", grade: undefined })],
    }),
  );
  expect(notes).toEqual([
    "Suspect Benchmark Cases, failed by every Trial on both sides: a, b. Check them before blaming a Workflow.",
    "1 Trial failed for an infrastructure reason, twice, and has no grade.",
    "Without a reference, so nothing shows they can be solved: c.",
    ...unattended,
  ]);
});

it("says before the start how many Trials will run and the smallest effect they can detect", () => {
  expect(setupOf(16, 5)).toBe(
    "160 Trials. The smallest gain this can likely detect is about 27 more pairs won than lost out of 100.",
  );
  expect(setupOf(2, 1)).toBe(
    "4 Trials. That is too few to likely detect even a candidate that wins every pair: add Benchmark Cases or Trials.",
  );
  expect(setupOf(1, 1)).toBe("2 Trials. One Benchmark Case can't give a verdict: add more.");
});

const slower: Guardrail = {
  measure: "turns",
  baseline: 4,
  candidate: 6,
  difference: 2,
  interval: [1, 3],
  limit: 0.2,
  broken: true,
};

it("says both when the candidate is better but breaks a guardrail", () => {
  const better = run({ guardrails: { turns: 0.2 }, comparison: comparison({ guardrails: [slower] }) });

  expect(headlineOf(better)).toMatchObject({
    verdict: "better",
    label: "Better, but over the Turns guardrail",
    detail:
      "The candidate is better than the baseline by more than the Margin of 10 pairs in 100. " +
      "Its Turns per Run is 50% above the baseline's, over the limit of 20%.",
  });
  expect(chipOf(better)).toEqual({
    status: "better",
    label: "Better, but over the Turns guardrail (+20 pairs in 100)",
  });
  expect(
    headlineOf(run({ comparison: comparison({ verdict: "better-within-margin", guardrails: [slower] }) }))!.label,
  ).toBe("Better, but not by the margin, and over the Turns guardrail");
  // Only a gain is weighed against what it costs, but a broken limit is always said.
  const worse = headlineOf(run({ comparison: comparison({ verdict: "worse", guardrails: [slower] }) }))!;
  expect(worse.label).toBe("Worse");
  expect(worse.detail).toContain("over the limit of 20%");
});

it("lists each guardrail for both sides, with the paired difference, its interval and the limit", () => {
  const { rows, notes } = guardrailsOf(
    run({
      guardrails: { cost: 0.5, turns: 0.2 },
      comparison: comparison({
        guardrails: [
          {
            measure: "estimatedCostUsd",
            baseline: 0.2,
            candidate: 0.1,
            difference: -0.1,
            interval: [-0.15, -0.05],
            limit: 0.5,
            broken: false,
          },
          slower,
          { measure: "latencyMs", baseline: 90_000, candidate: 90_000, difference: 0 },
        ],
      }),
    }),
  );

  expect(rows).toEqual([
    {
      name: "Estimated cost per Run",
      baseline: "~$0.20 est.",
      candidate: "~$0.10 est.",
      difference: "-~$0.10 est.",
      interval: "-~$0.15 est. to -~$0.05 est.",
      limit: "At most 50% more: within",
    },
    {
      name: "Turns per Run",
      baseline: "4",
      candidate: "6",
      difference: "+2",
      interval: "+1 to +3",
      limit: "At most 20% more: over",
    },
    { name: "Duration per Run", baseline: "1 min 30 s", candidate: "1 min 30 s", difference: "none" },
  ]);
  expect(notes).toEqual([]);
});

it("shows no cost figure it doesn't have, and says when a cost limit couldn't be checked", () => {
  const unknown = guardrailsOf(
    run({ guardrails: { cost: 0.1 }, comparison: comparison({ guardrails: [], costUnknown: true }) }),
  );
  expect(unknown.rows).toEqual([]);
  expect(unknown.notes).toEqual([
    "No cost is given: some Trials used a model that Telemachus has no price for, and 0 would not be a real figure.",
    "The cost guardrail could not be checked.",
  ]);

  const apart = guardrailsOf(
    run({
      guardrails: { cost: 0.1 },
      comparison: comparison({
        guardrails: [
          { measure: "costUsd", baseline: 1, limit: 0.1 },
          { measure: "credits", candidate: 2, limit: 0.1 },
        ],
      }),
    }),
  );
  expect(apart.rows.map((r) => [r.baseline, r.candidate, r.difference])).toEqual([
    ["$1.00", "-", "-"],
    ["-", "2 credits", "-"],
  ]);
  expect(apart.notes).toEqual([
    "The two sides are not billed in the same units, so their costs are not set against each other.",
    "The cost guardrail could not be checked.",
  ]);
});

it("gives pass^k and pass@k of both sides", () => {
  const reliability = {
    k: 3,
    baseline: { everyTime: 0.2083, atLeastOnce: 0.875 },
    candidate: { everyTime: 0.425, atLeastOnce: 0.95 },
  };

  expect(reliabilityOf(run({ comparison: comparison({ reliability }) }))).toEqual([
    { name: "pass^3: all of 3 Trials pass", baseline: "20.8%", candidate: "42.5%" },
    { name: "pass@3: at least 1 of 3 Trials passes", baseline: "87.5%", candidate: "95%" },
  ]);
  expect(reliabilityOf(run({ comparison: comparison() }))).toEqual([]);
});

it("makes a strip of each Benchmark Case: every Trial's result on both sides, with its Run", () => {
  const strips = stripsOf(
    run({
      suspect: ["b"],
      trials: [
        trial({ case: "b", number: 1, grade: 0, runId: "r1" }),
        trial({ case: "a", number: 2, side: "candidate", grade: 0.5, runId: "r2" }),
        trial({ case: "a", number: 1, side: "candidate", status: "running", grade: undefined }),
        trial({ case: "a", number: 1, runId: "r3" }),
        trial({ case: "a", number: 2, status: "ungraded", grade: undefined, errorKind: "infrastructure" }),
        trial({ case: "b", number: 1, side: "candidate", status: "waiting", grade: undefined }),
      ],
    }),
  );

  expect(strips.map((s) => [s.case, s.suspect])).toEqual([
    ["a", false],
    ["b", true],
  ]);
  expect(strips[0]!.sides.map((s) => [s.name, s.trials.map((t) => t.result)])).toEqual([
    ["Baseline", ["pass", "no grade"]],
    ["Candidate", ["running", "0.5"]],
  ]);
  expect(strips[0]!.sides[0]!.trials[0]).toEqual({
    number: 1,
    result: "pass",
    tone: "pass",
    name: "Baseline Trial 1 of a: pass",
    runId: "r3",
  });
  expect(strips[1]!.sides[0]!.trials[0]).toMatchObject({ result: "fail", tone: "fail" });
  const stopped = stripsOf(run({ trials: [trial({ status: "not-run", grade: undefined })] }));
  expect(stopped[0]!.sides[0]!.trials[0]).toMatchObject({ result: "not run", tone: "none" });
});

it("makes a strip of one Setup's Trials only, with the mean grade of each Benchmark Case", () => {
  const strips = stripsOf(
    run({
      measured: { workflowId: "w" },
      trials: [
        trial({ case: "a", side: "setup", number: 1, grade: 1, runId: "r1" }),
        trial({ case: "a", side: "setup", number: 2, grade: 0.5, runId: "r2" }),
        trial({ case: "a", side: "setup", number: 3, status: "ungraded", grade: undefined }),
      ],
    }),
  );
  expect(strips[0]!.sides.map((s) => [s.name, s.trials.map((t) => t.result)])).toEqual([
    ["Setup", ["pass", "0.5", "no grade"]],
  ]);
  expect(strips[0]!.mean).toBe("mean grade 75%, 2 graded Trials");
});

it("notes the Cases that pass everywhere, and the Trials run again", () => {
  const notes = notesOf(
    run({
      trials: [
        trial({ case: "easy" }),
        trial({ case: "easy", side: "candidate", retried: { error: "529" } }),
        // One side only, so nothing is said of it.
        trial({ case: "half" }),
        trial({ case: "mixed", grade: 0 }),
        trial({ case: "mixed", side: "candidate" }),
      ],
    }),
  );

  expect(notes.slice(0, 2)).toEqual([
    "1 Trial was run again after an infrastructure failure.",
    "Passed by every Trial on both sides, so they can show no difference: easy.",
  ]);
});

const versionOf = (version: string, mean: Partial<Measure>, runCount = 2) => {
  const measure = { ...emptyMeasure(), inputTokens: 10, ...mean };
  return { version, runCount, firstRunAt: "", lastRunAt: "", mean: measure, steps: { write: measure } };
};
const performance = (...versions: ReturnType<typeof versionOf>[]): Performance => ({
  runs: [],
  guards: [],
  workflows: [{ workflowId: "writer", workflowName: "Writer", versions }],
});
const side = (version: string) => ({ workflowId: "writer", version });
const sides = { baseline: side("v1"), candidate: side("v2") };

describe("the cost estimate before a start", () => {
  it("is each Workflow Version's mean past Run, times the Trials of its side", () => {
    const past = performance(versionOf("v1", { costUsd: 0.1 }, 3), versionOf("v2", { costUsd: 0.2 }, 1));

    expect(estimateOf(past, sides, 10)).toBe(
      "Estimated cost, from past Runs: baseline $1.00 (3 Runs), candidate $2.00 (1 Run), $3.00 in all.",
    );
  });

  it("keeps the units apart in the total", () => {
    const past = performance(versionOf("v1", { estimatedCostUsd: 0.1 }), versionOf("v2", { credits: 1 }));

    expect(estimateOf(past, sides, 10)).toContain("~$1.00 est. · 10 credits in all.");
  });

  it("says 'no estimate' for a Version with no past Run, and has no total", () => {
    const past = performance(versionOf("v1", { costUsd: 0.1 }));

    expect(estimateOf(past, sides, 10)).toBe(
      "Estimated cost, from past Runs: baseline $1.00 (2 Runs), candidate no estimate.",
    );
  });

  it("says 'no estimate' rather than 0 when the past Runs have no price", () => {
    expect(estimateOf(performance(versionOf("v1", {}), versionOf("v2", {})), sides, 10)).toBe(
      "Estimated cost, from past Runs: baseline no estimate, candidate no estimate.",
    );
  });
});

it("says that a Benchmark Run is paused, why, and when it goes on", () => {
  const reason = "5-hour limit reached";
  const at = "2026-12-14T15:00:00.000Z";
  const paused = (resetsAt?: string) =>
    run({ status: "running", pause: { reason, ...(resetsAt ? { resetsAt } : {}), resumesAt: at } });

  expect(pauseOf(paused(at))).toBe(
    `Paused at a subscription limit: 5-hour limit reached. It goes on at the reset time, ${when(at)}.`,
  );
  expect(pauseOf(paused())).toBe(
    `Paused at a subscription limit: 5-hour limit reached. No reset time was given: it tries again at ${when(at)}.`,
  );
  expect(pauseOf(run())).toBeUndefined();
  expect(chipOf(paused())).toEqual({ status: "paused", label: "Paused" });
});

it("says why a Benchmark Run stopped early, first among the validity notes", () => {
  const trials = [trial(), trial({ status: "not-run", grade: undefined })];

  expect(progressOf(run({ trials }))).toBe("1 of 2 Trials done · 1 not run");
  expect(notesOf(run({ trials, stopped: "operator" }))[0]).toBe(
    "You stopped it early: the verdict covers only the completed Trials.",
  );
  expect(notesOf(run({ trials, stopped: "budget", budget: 0.5, spentUsd: 0.8 }))[0]).toBe(
    "It stopped early, having spent $0.80 of its $0.50 budget: the verdict covers only the completed Trials.",
  );
  expect(chipOf(run({ status: "running", stopped: "operator" }))).toEqual({ status: "running", label: "Stopping" });
});

it("marks an unconfined Benchmark Run in history and in its validity notes", () => {
  const unconfined = run({ unconfined: true, comparison: comparison() });

  expect(chipOf(unconfined)).toEqual({ status: "better", label: "Better (+20 pairs in 100) · unconfined" });
  expect(chipOf(run({ unconfined: true, status: "running" })).label).toBe("Running · unconfined");
  expect(notesOf(unconfined)[0]).toContain("without Trial Confinement");
});

describe("judging", () => {
  const judge = { profile: "Grading", provider: "anthropic" as const, model: "m" };
  const spent = (costUsd: number) => ({ costUsd, estimatedCostUsd: 0, credits: 0 });

  it("says for each judge what it gave the Trial and why", () => {
    const said = (judgement: object) => judgementsOf(trial({ judgements: [{ judge, ...judgement }] }))[0];
    expect(said({ grade: 1, reasoning: "Complete." })).toEqual({ said: "Grading: pass", reasoning: "Complete." });
    expect(said({ grade: 0, reasoning: "Missing." })).toEqual({ said: "Grading: fail", reasoning: "Missing." });
    expect(said({ grade: 0.7, reasoning: "Close." })).toEqual({ said: "Grading: 0.7", reasoning: "Close." });
    expect(said({ error: "503" })).toEqual({ said: "Grading: no grade" });
    expect(judgementsOf(trial())).toEqual([]);
  });

  it("names the judge and counts what its calls cost, apart from the Trials", () => {
    const judged = (...costs: (ReturnType<typeof spent> | undefined)[]) =>
      run({
        judges: [judge],
        trials: costs.map((cost, i) =>
          trial({ number: i + 1, judgements: [{ judge, grade: 1, ...(cost ? { cost } : {}) }] }),
        ),
      });

    expect(judgingOf(judged(spent(0.25), spent(0.5)))).toBe(
      "Judge: Grading (m on anthropic). Judge calls, not part of the Trials' cost: $0.75.",
    );
    expect(judgingOf(judged(spent(0.25), undefined))).toBe(
      "Judge: Grading (m on anthropic). Judge calls, not part of the Trials' cost: not known.",
    );
    expect(judgingOf(judged())).toBe("Judge: Grading (m on anthropic).");
    expect(judgingOf(run())).toBeUndefined();
  });
});

describe("calibration", () => {
  const judge = { profile: "Grading", provider: "anthropic" as const, model: "m" };
  const thresholds = { minLabels: 30, minKappa: 0.4, trustedLabels: 100, trustedKappa: 0.6 };
  const calibration = (labels: number, kappa: number | undefined, trust: "refused" | "partial" | "full") => ({
    thresholds,
    passes: labels - 1,
    fails: 1,
    judges: [{ judge, labels, trust, ...(kappa === undefined ? {} : { kappa }) }],
  });

  it("says how far each judge is to be trusted, and by what", () => {
    expect(calibrationLines(calibration(12, undefined, "refused"))).toEqual([
      "Grading: 12 labels, κ = not measurable. A Benchmark Run needs 30 labels and κ 0.4.",
    ]);
    expect(calibrationLines(calibration(34, 0.518, "partial"))).toEqual([
      "Grading: 34 labels, κ = 0.52. Not yet fully calibrated: that takes 100 labels and κ 0.6.",
    ]);
    expect(calibrationLines(calibration(1, 1, "full"))).toEqual(["Grading: 1 label, κ = 1.00. Fully calibrated."]);
  });

  it("counts the passes and fails labelled, and asks for plenty of fails", () => {
    expect(labelledSoFar({ passes: 1, fails: 2 })).toBe(
      "Labelled so far: 1 pass and 2 fails. Label plenty of fails: only they show up a lenient judge.",
    );
  });

  it("marks a Benchmark Run made to collect results to label, which has no verdict", () => {
    expect(chipOf(run({ collectingLabels: true }))).toEqual({ status: "finished", label: "To label" });
  });
});

describe("a Judge Panel", () => {
  const judges = [
    { profile: "Ann", provider: "anthropic" as const, model: "a" },
    { profile: "Otto", provider: "openai" as const, model: "o" },
    { profile: "Zoe", provider: "azure-openai" as const, model: "z" },
    { profile: "Cleo", provider: "anthropic" as const, model: "c" },
  ];
  /** A Trial on which the members voted these, undefined being one who could not be asked. */
  const voted = (votes: (number | undefined)[], more: Partial<TrialRecord> = {}) =>
    trial({
      judgements: votes.map((grade, i) => ({
        judge: judges[i]!,
        ...(grade === undefined ? { error: "503" } : { grade, reasoning: `Vote ${i}.` }),
      })),
      judgeScale: "pass-fail",
      ...more,
    });

  it("shows each member's vote with its reasoning", () => {
    expect(judgementsOf(voted([1, 0, undefined]))).toEqual([
      { said: "Ann: pass", reasoning: "Vote 0." },
      { said: "Otto: fail", reasoning: "Vote 1." },
      { said: "Zoe: no grade" },
    ]);
  });

  it("says what the votes come to, and how", () => {
    expect(panelGradeOf(voted([1, 1, 0], { grade: 1 }))).toBe("Judge Panel: pass, by 2 passes and 1 fail.");
    expect(panelGradeOf(voted([1, 1, 0, 0], { grade: 0 }))).toBe(
      "Judge Panel: fail, by 2 passes and 2 fails: a tie fails.",
    );
    expect(panelGradeOf(voted([0.9, 0.5, 0.2], { grade: 0.533333333333, judgeScale: "score" }))).toBe(
      "Judge Panel: 0.53, the mean of 3 scores.",
    );
    expect(panelGradeOf(voted([1, undefined, 1], { status: "ungraded", grade: undefined }))).toBe(
      "Judge Panel: no grade, since not every member answered.",
    );
    // One judge is no panel.
    expect(panelGradeOf(voted([1], { grade: 1 }))).toBeUndefined();
  });

  it("lists the Trials the panel split on, with the votes", () => {
    const agreed = voted([1, 1, 1]);
    const split = voted([1, 0, 1], { case: "b", side: "candidate", number: 2 });

    expect(splitsOf(run({ judges: judges.slice(0, 3), trials: [agreed, split] }))).toEqual([
      { trial: split, name: "b, Trial 2, Candidate", votes: "Ann: pass, Otto: fail, Zoe: pass" },
    ]);
    expect(splitsOf(run({ judges: judges.slice(0, 3), trials: [agreed] }))).toEqual([]);
    // One judge can't split: there is no such list.
    expect(splitsOf(run({ judges: judges.slice(0, 1) }))).toBeUndefined();
    expect(splitsOf(run())).toBeUndefined();
  });

  it("is named as one, with every member", () => {
    expect(judgingOf(run({ judges: judges.slice(0, 3), trials: [] }))).toBe(
      "Judge Panel: Ann (a on anthropic), Otto (o on openai), Zoe (z on azure-openai).",
    );
  });

  it("says how far the panel is to be trusted, and how each member agrees", () => {
    const member = (i: number, kappa: number) => ({ judge: judges[i]!, labels: 34, kappa, trust: "refused" as const });

    expect(
      calibrationLines({
        thresholds: { minLabels: 30, minKappa: 0.4, trustedLabels: 100, trustedKappa: 0.6 },
        passes: 20,
        fails: 14,
        judges: [member(0, 0.3), member(1, 0.7), member(2, 0.2)],
        panel: { labels: 34, kappa: 0.52, trust: "partial" },
      }),
    ).toEqual([
      "Judge Panel: 34 labels, κ = 0.52. Not yet fully calibrated: that takes 100 labels and κ 0.6.",
      "Ann: 34 labels, κ = 0.30.",
      "Otto: 34 labels, κ = 0.70.",
      "Zoe: 34 labels, κ = 0.20.",
    ]);
  });
});

describe("the cost estimate before measuring one Setup", () => {
  it("is its Workflow Version's mean past Run, times the Trials", () => {
    const past = performance(versionOf("v1", { costUsd: 0.1 }, 3));

    expect(estimateOfSetup(past, side("v1"), 10)).toBe("Estimated cost, from past Runs: $1.00 (3 Runs).");
  });

  it("says there is none for a Setup that matches no past Run", () => {
    expect(estimateOfSetup(performance(versionOf("v1", { costUsd: 0.1 })), { workflowId: "writer" }, 10)).toBe(
      "Estimated cost, from past Runs: none of this Setup.",
    );
  });
});

it("names a Setup by the commit it was read from, the Workflow Version it matches, or as a draft", () => {
  expect(measuredAs({ commit: "abc1234567", version: "abc1234567" })).toBe("as commit abc1234 has it");
  expect(measuredAs({ version: "def4567890" })).toBe("as committed at def4567");
  expect(measuredAs({})).toBe("with changes that were not committed, so it is a draft");
});
