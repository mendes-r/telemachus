/** What a Retrospective's report says in words, on screen and as Markdown. Pure. */
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Retrospective, RetrospectiveFinding, RunRecord } from "../engine/index.js";
import { compact, cost, duration, modelLabel } from "./format.js";

const tokens = (input: number, output: number) => `${compact(input)} tokens in and ${compact(output)} out`;

/** Where the record doesn't say all, "at least" stands before each figure that may be more, and before no other. */
export function costInWords({
  workMs,
  waitMs = 0,
  inputTokens = 0,
  outputTokens = 0,
  resultCharacters = 0,
  incomplete,
}: RetrospectiveFinding["cost"]): string {
  const least = incomplete ? "at least " : "";
  const parts = [
    incomplete && workMs === undefined && "Its time isn't recorded",
    incomplete && workMs === 0 && "Not all of its time is recorded",
    !!workMs && `${least}${duration(workMs)} of work`,
    waitMs > 0 && `${least}${duration(waitMs)} waiting for the Operator`,
    inputTokens + outputTokens > 0 && least + tokens(inputTokens, outputTokens),
    resultCharacters > 0 && `${compact(resultCharacters)} characters of tool results to read`,
  ].filter((p) => typeof p === "string");
  return parts.length === 0 ? "No time or tokens of its own" : parts.join(", ").replace(/^at least/, "At least");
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

/** A plain text on one line, with nothing in it taken for Markdown, HTML or a link. */
const plain = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>#~|&$@]|:(?=\/\/)|(?<=\bwww)\./gi, "\\$&")
    // What makes a list or a heading only where the line starts.
    .replace(/^[-+=]/, "\\$&")
    .replace(/^(\d+)([.)])/, "$1\\$2");

/** A plain text with its own lines, as a quote. */
const quoted = (text: string) =>
  text
    .trim()
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim().split("\n").map(plain).join("\\\n"))
    .join("\n\n")
    .replace(/^/gm, "> ");

/** The Markdown a model wrote, as it is, but with HTML as the text it is on screen, and nothing left open at its end. */
function modelMarkdown(text: string): string {
  let shown = "";
  let from = 0;
  const visit = (node: Nodes) => {
    if (node.type === "html") {
      const { start, end } = node.position!;
      shown += text.slice(from, start.offset) + text.slice(start.offset, end.offset).replaceAll("<", "\\<");
      from = end.offset!;
    } else if ("children" in node) node.children.forEach(visit);
  };
  visit(fromMarkdown(text));
  shown += text.slice(from);
  // Only a fence of its own takes in what follows: one in a list or a quote ends with that.
  const last = fromMarkdown(`${shown}\n\nWhat follows`).children.at(-1);
  const open = last?.type === "code" && /^\s*(`{3,}|~{3,})/.exec(shown.slice(last.position!.start.offset))?.[1];
  return open ? `${shown}\n${open}` : shown;
}

/** A text just as it is, in a fence longer than any run of backticks in it. */
function fenced(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}\n${text}${text.endsWith("\n") ? "" : "\n"}${fence}`;
}

function findingMarkdown(finding: RetrospectiveFinding): string[] {
  const { title, effect, cost: spent, cause, certainty, change, evidence } = finding;
  return [
    `## ${plain(title)}`,
    ...(effect === "failure" ? [CAUSED_FAILURE] : []),
    `**Cost:** ${costInWords(spent)}`,
    `**Cause** (${certainty === "shown" ? "shown by the Run" : "likely"})`,
    modelMarkdown(cause),
    `**The change belongs in** ${plain(belongsTo(finding))}`,
    "**Proposed change**",
    modelMarkdown(change),
    ...replacementTexts(finding).flatMap(([name, text]) => [`${name}:`, fenced(text)]),
    "**Evidence**",
    evidence
      .map(({ event, shows, step, visit = 1 }) => {
        const at = [...(step ? [plain(step)] : []), ...(visit > 1 ? [`visit ${visit}`] : []), `event ${event}`].join(
          ", ",
        );
        return `- ${[plain(shows), `(${at})`].filter(Boolean).join(" ")}`;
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
    `# Retrospective of ${plain(workflowName)}`,
    `The Run started ${dated(startedAt)}.`,
    ...(question ? [quoted(question)] : []),
    ...(answer ? [modelMarkdown(answer)] : []),
    ...(findings.length > 0 ? findings.flatMap(findingMarkdown) : [nothingToChange(report)]),
    ...(notes.length > 0 ? ["## Notes", notes.map((n) => `- ${n}`).join("\n")] : []),
    `---`,
    `Made ${dated(report.startedAt)} through ${plain(modelLabel(model))}: ${spentOn(report)}.`,
  ]
    .join("\n\n")
    .concat("\n");
}
