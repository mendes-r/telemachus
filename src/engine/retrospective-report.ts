/** What a Retrospective says, and how what its model submits is checked (ADR 0022). Pure. */
import { z } from "zod";
import type { Cost } from "./provider-catalog.js";
import type { ResolvedModel } from "./model-profile.js";
import { costOfEvents, timesKept, visitAt, type EvidenceCost, type ExaminedRun } from "./run-times.js";

/** The most findings a report has. */
export const MAX_FINDINGS = 5;

const text = (most: number) => z.string().trim().min(1).max(most);

const FindingSchema = z.object({
  title: text(200).describe("What to know, in a few words"),
  effect: z
    .enum(["failure", "cost"])
    .describe("failure: it caused a failure or a wrong result. cost: it only took time or tokens"),
  cause: text(3000).describe("Why it happened"),
  certainty: z
    .enum(["shown", "likely"])
    .describe("shown: the events themselves show the cause. likely: you infer it from them"),
  // Whether each is an event of the Run is checked below: a finding that fails that is dropped, not sent back.
  evidence: z
    .array(
      z.object({
        event: z.number().describe("The event's number"),
        shows: z.string().max(500).describe("What it shows, in a few words"),
      }),
    )
    .max(200)
    .describe("Every event the finding rests on, and that is part of its cost"),
  belongs: z.enum(["workflow", "skill", "agents-md", "environment", "telemachus"]).describe("Where the change belongs"),
  place: text(300).optional().describe("The Step, skill or file to change"),
  change: text(6000).describe("What to change"),
  replacement: z
    .object({
      old: z.string().max(10_000).describe("The text as it is today, word for word; empty for new text"),
      new: z.string().max(10_000).describe("The text to put in its place"),
    })
    .optional()
    .describe("The exact text to replace, when the change is one of text"),
});

export const SubmissionSchema = z.object({
  answer: text(4000).optional().describe("The answer to the asker's question; needed when there is one"),
  findings: z.array(FindingSchema).max(20).describe("What is worth changing; empty when nothing is"),
});
type Submission = z.infer<typeof SubmissionSchema>;

/** One event a finding rests on, by its index in the Run's `events`. */
export interface Evidence {
  event: number;
  shows: string;
  /** The Step and visit it belongs to; absent for an event of the Run as a whole. */
  step?: string;
  visit?: number;
}

export interface RetrospectiveFinding extends Omit<Submission["findings"][number], "evidence"> {
  evidence: Evidence[];
  /** What the events named cost together, worked out by Telemachus; see `costOfEvents`. */
  cost: EvidenceCost;
}

/** The report of one Retrospective, as it is kept. */
export interface Retrospective {
  id: string;
  runId: string;
  /** What the asker wanted to know, and the answer. */
  question?: string;
  answer?: string;
  model: ResolvedModel;
  startedAt: string;
  finishedAt: string;
  turns: number;
  /** What making it spent: no part of the Run's figures. */
  usage: Cost & { inputTokens: number; outputTokens: number };
  /** At most five, what matters most first. Empty when nothing is worth changing. */
  findings: RetrospectiveFinding[];
  /** The findings left out because they named no event, or one that doesn't exist. */
  dropped: number;
  /** Whether the Run's Turns and tool calls have times. Those of a Run saved before they were kept are "missing". */
  times: "kept" | "partly" | "missing";
  /** The Workflow has a Benchmark, so a Measurement can tell whether a change helped. */
  hasBenchmark: boolean;
}

/**
 * The findings worth keeping, each with its cost: what caused a failure or a wrong result first, then by the time the
 * Steps worked, then by tokens, then by the time the Operator was waited for. That comes last because an approval given
 * the next morning would outweigh everything else. Findings that cost the same keep the model's order.
 */
export function checkedFindings(
  run: ExaminedRun,
  submitted: Submission["findings"],
): Pick<Retrospective, "findings" | "dropped" | "times"> {
  const grounded = submitted.filter(
    ({ evidence }) => evidence.length > 0 && evidence.every(({ event }) => Object.hasOwn(run.events, event)),
  );
  const findings = grounded.map((finding): RetrospectiveFinding => ({
    ...finding,
    evidence: finding.evidence.map(({ event, shows }) => {
      const visit = visitAt(run, event);
      return { event, shows, ...(visit ? { step: visit.step, visit: visit.visit } : {}) };
    }),
    cost: costOfEvents(
      run,
      finding.evidence.map((e) => e.event),
    ),
  }));
  const tokens = ({ cost }: RetrospectiveFinding) => (cost.inputTokens ?? 0) + (cost.outputTokens ?? 0);
  findings.sort(
    (a, b) =>
      Number(b.effect === "failure") - Number(a.effect === "failure") ||
      (b.cost.workMs ?? 0) - (a.cost.workMs ?? 0) ||
      tokens(b) - tokens(a) ||
      (b.cost.waitMs ?? 0) - (a.cost.waitMs ?? 0),
  );
  return {
    findings: findings.slice(0, MAX_FINDINGS),
    dropped: submitted.length - grounded.length,
    times: timesKept(run.events),
  };
}
