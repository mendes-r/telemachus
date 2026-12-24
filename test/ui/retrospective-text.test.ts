import { describe, expect, it } from "vitest";
import type { Retrospective, RetrospectiveFinding } from "../../src/engine/index.js";
import { costInWords, notesOf, nothingToChange, reportMarkdown } from "../../src/ui/retrospective-text.js";

const finding = (more: Partial<RetrospectiveFinding> = {}): RetrospectiveFinding => ({
  title: "The PR Step waited for checks nobody asked for",
  effect: "cost",
  cause: "It polled `npm run check` with sleep.",
  certainty: "shown",
  evidence: [{ event: 41, shows: "sleep 90", step: "pr", visit: 2 }],
  belongs: "workflow",
  place: "Step pr",
  change: "Say that the checks were already run.",
  cost: { workMs: 1_047_000 },
  ...more,
});
const report = (more: Partial<Retrospective> = {}): Retrospective => ({
  id: "x",
  runId: "r",
  model: { profile: "deep", provider: "claude-code", model: "opus" },
  startedAt: "2026-12-23T12:00:00.000Z",
  finishedAt: "2026-12-23T12:02:03.000Z",
  turns: 12,
  usage: { inputTokens: 120_000, outputTokens: 3_000, costUsd: 0, estimatedCostUsd: 0, credits: 0 },
  findings: [finding()],
  dropped: 0,
  times: "kept",
  hasBenchmark: false,
  ...more,
});

describe("what a finding cost, in words", () => {
  it.each([
    [{ workMs: 1_047_000 }, "17 min 27 s of work"],
    [{ workMs: 1_047_000, incomplete: true as const }, "At least 17 min 27 s of work"],
    [
      { workMs: 60_000, waitMs: 5_000, inputTokens: 12_345, outputTokens: 300, resultCharacters: 80_000 },
      "1 min 0 s of work, 5 s waiting for the Operator, 12.3k tokens in and 300 out, 80k characters of tool results to read",
    ],
    [{ workMs: 0, waitMs: 5_000 }, "5 s waiting for the Operator"],
    [{ incomplete: true as const }, "Not known: the Run's record doesn't say"],
    [{}, "No time or tokens of its own"],
  ])("%j", (cost, words) => expect(costInWords(cost)).toBe(words));
});

describe("what a report says beside its findings", () => {
  it("is nothing when all is known", () => expect(notesOf(report())).toEqual([]));

  it("tells of missing times, findings left out and the Benchmark", () => {
    expect(notesOf(report({ times: "missing", dropped: 1, hasBenchmark: true }))).toEqual([
      "This Run was recorded before Telemachus kept the times of Turns and tool calls, so a finding may have cost more than it says.",
      "1 finding was left out, because nothing in the Run backs it.",
      "This Workflow has a Benchmark: a Measurement can tell whether a change helped.",
    ]);
    expect(notesOf(report({ times: "partly", dropped: 2 }))).toEqual([
      "Some Turns and tool calls of this Run have no times, so a finding may have cost more than it says.",
      "2 findings were left out, because nothing in the Run backs them.",
    ]);
  });

  it("tells nothing worth changing from findings left out", () => {
    expect(nothingToChange(report({ findings: [] }))).toBe("Nothing worth changing was found.");
    const left = nothingToChange(report({ findings: [], dropped: 2 }));
    expect(left).toContain("2 findings were left out");
    expect(left).toContain("doesn't mean there is nothing worth changing");
    // Said once.
    expect(notesOf(report({ findings: [], dropped: 2, hasBenchmark: true }))).toEqual([]);
  });
});

describe("a report as Markdown", () => {
  const run = { workflowName: "Matt's Flow", startedAt: "2026-12-22T12:00:00.000Z" };

  it("has all of the report, in the order it is read", () => {
    const text = reportMarkdown(
      report({
        question: "Why so slow?\nIt was the PR.",
        answer: "It **waited**.",
        hasBenchmark: true,
        findings: [finding({ replacement: { old: "Open a PR.", new: "Open a PR.\nDon't run checks." } })],
      }),
      run,
    );
    const parts = [
      "# Retrospective of Matt's Flow",
      "2026", // when the Run started
      "> Why so slow?\n> It was the PR.",
      "It **waited**.",
      "## The PR Step waited for checks nobody asked for",
      "17 min 27 s of work",
      "**Cause** (shown by the Run)",
      "It polled `npm run check` with sleep.",
      "the Workflow: Step pr",
      "Say that the checks were already run.",
      "```\nOpen a PR.\n```",
      "```\nOpen a PR.\nDon't run checks.\n```",
      "- sleep 90 (pr, visit 2, event 41)",
      "a Measurement can tell",
      "deep — Claude Code · opus",
      "2 min 3 s, 12 Turns, 120k tokens in and 3k out",
    ];
    let from = 0;
    for (const part of parts) {
      const at = text.indexOf(part, from);
      expect(at, part).toBeGreaterThanOrEqual(0);
      from = at;
    }
  });

  it("fences the replacement in more backticks than it holds", () => {
    const old = "Run:\n````sh\nnpm test\n````\n";
    const text = reportMarkdown(report({ findings: [finding({ replacement: { old, new: "" } })] }), run);
    expect(text).toContain(`\`\`\`\`\`\n${old}\`\`\`\`\``);
    expect(text).toContain("Text to take out");
  });

  it("keeps a title and what evidence shows on their own line", () => {
    const text = reportMarkdown(
      report({ findings: [finding({ title: "One\n# Two", evidence: [{ event: 3, shows: "a\n\nb" }] })] }),
      run,
    );
    expect(text).toContain("## One # Two\n");
    expect(text).toContain("- a b (event 3)");
  });

  it("says so when there is nothing to change", () =>
    expect(reportMarkdown(report({ findings: [] }), run)).toContain("Nothing worth changing was found."));
});
