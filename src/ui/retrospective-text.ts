/** What a Retrospective's report says in words, on screen and as Markdown. Pure. */
import type { Retrospective, RetrospectiveFinding, RunRecord } from "../engine/index.js";
import { compact, cost, duration, modelLabel } from "./format.js";

const tokens = (input: number, output: number) => `${compact(input)} tokens in and ${compact(output)} out`;

export function costInWords({
  workMs = 0,
  waitMs = 0,
  inputTokens = 0,
  outputTokens = 0,
  resultCharacters = 0,
  incomplete,
}: RetrospectiveFinding["cost"]): string {
  const parts = [
    workMs > 0 && `${duration(workMs)} of work`,
    waitMs > 0 && `${duration(waitMs)} waiting for the Operator`,
    inputTokens + outputTokens > 0 && tokens(inputTokens, outputTokens),
    resultCharacters > 0 && `${compact(resultCharacters)} characters of tool results to read`,
  ].filter((p) => p !== false);
  if (parts.length === 0)
    return incomplete ? "Not known: the Run's record doesn't say" : "No time or tokens of its own";
  return `${incomplete ? "At least " : ""}${parts.join(", ")}`;
}

export const CERTAINTY: Record<RetrospectiveFinding["certainty"], string> = {
  shown: "Shown by the Run",
  likely: "Likely",
};
export const CAUSED_FAILURE = "It caused a failure or a wrong result.";

const PLACES: Record<RetrospectiveFinding["belongs"], string> = {
  workflow: "the Workflow",
  skill: "a skill",
  "agents-md": "AGENTS.md",
  environment: "the repository's environment",
  telemachus: "Telemachus itself",
};
/** Where a change belongs, as it follows "In". */
export const belongsTo = ({ belongs, place }: RetrospectiveFinding) => PLACES[belongs] + (place ? `: ${place}` : "");

/** What each text of an exact replacement is, with the empty one of new or removed text left out. */
export function replacementTexts({ replacement }: RetrospectiveFinding): [string, string][] {
  if (!replacement) return [];
  const { old, new: put } = replacement;
  if (!old) return put ? [["Text to add", put]] : [];
  return put
    ? [
        ["Text today", old],
        ["Put in its place", put],
      ]
    : [["Text to take out", old]];
}

const leftOut = (n: number) => (n === 1 ? "1 finding was left out" : `${n} findings were left out`);
const unbacked = (n: number) => `${leftOut(n)}, because nothing in the Run backs ${n === 1 ? "it" : "them"}.`;

/** A report with no findings: nothing worth changing is not the same as findings that had to be left out. */
export const nothingToChange = ({ dropped }: Retrospective) =>
  dropped === 0
    ? "Nothing worth changing was found."
    : `No finding is left. ${unbacked(dropped)} That doesn't mean there is nothing worth changing.`;

/** What to know when reading the findings. */
export function notesOf({ findings, times, dropped, hasBenchmark }: Retrospective): string[] {
  if (findings.length === 0) return [];
  const more = "so a finding may have cost more than it says.";
  return [
    times === "missing" && `This Run was recorded before Telemachus kept the times of Turns and tool calls, ${more}`,
    times === "partly" && `Some Turns and tool calls of this Run have no times, ${more}`,
    dropped > 0 && unbacked(dropped),
    hasBenchmark && "This Workflow has a Benchmark: a Measurement can tell whether a change helped.",
  ].filter((n) => n !== false);
}

/** What making the report took. It is no part of the Run's figures. */
export function spentOn({ startedAt, finishedAt, turns, usage }: Retrospective): string {
  const money = cost(usage);
  return [
    duration(Date.parse(finishedAt) - Date.parse(startedAt)),
    `${turns} ${turns === 1 ? "Turn" : "Turns"}`,
    tokens(usage.inputTokens, usage.outputTokens),
    ...(money === "-" ? [] : [money]),
  ].join(", ");
}

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const dated = (iso: string) => WHEN.format(new Date(iso));
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** A text just as it is, in a fence longer than any run of backticks in it. */
function fenced(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}\n${text}${text.endsWith("\n") ? "" : "\n"}${fence}`;
}

function findingMarkdown(finding: RetrospectiveFinding): string[] {
  const { title, effect, cost: spent, cause, certainty, change, evidence } = finding;
  return [
    `## ${oneLine(title)}`,
    ...(effect === "failure" ? [CAUSED_FAILURE] : []),
    `**Cost:** ${costInWords(spent)}`,
    `**Cause** (${certainty === "shown" ? "shown by the Run" : "likely"})`,
    cause,
    `**The change belongs in** ${oneLine(belongsTo(finding))}`,
    "**Proposed change**",
    change,
    ...replacementTexts(finding).flatMap(([name, text]) => [`${name}:`, fenced(text)]),
    "**Evidence**",
    evidence
      .map(({ event, shows, step, visit = 1 }) => {
        const at = [...(step ? [step] : []), ...(visit > 1 ? [`visit ${visit}`] : []), `event ${event}`].join(", ");
        return `- ${[oneLine(shows), `(${at})`].filter(Boolean).join(" ")}`;
      })
      .join("\n"),
  ];
}

/** The whole report, to paste elsewhere. */
export function reportMarkdown(
  report: Retrospective,
  { workflowName, startedAt }: Pick<RunRecord, "workflowName" | "startedAt">,
): string {
  const { question, answer, findings, model } = report;
  const notes = notesOf(report);
  return [
    `# Retrospective of ${oneLine(workflowName)}`,
    `The Run started ${dated(startedAt)}.`,
    ...(question ? [question.replace(/^/gm, "> ")] : []),
    ...(answer ? [answer] : []),
    ...(findings.length > 0 ? findings.flatMap(findingMarkdown) : [nothingToChange(report)]),
    ...(notes.length > 0 ? ["## Notes", notes.map((n) => `- ${n}`).join("\n")] : []),
    `---`,
    `Made ${dated(report.startedAt)} through ${oneLine(modelLabel(model))}: ${spentOn(report)}.`,
  ]
    .join("\n\n")
    .concat("\n");
}
