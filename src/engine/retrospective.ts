/** Asks a model to examine one finished Run: what it is told, the tools it gets, and what becomes of its findings. */
import { tmpdir } from "node:os";
import { z } from "zod";
import { limitText } from "./asked-model.js";
import type { ResolvedModel } from "./model-profile.js";
import type { ProviderCatalog } from "./provider-catalog.js";
import { checkedFindings, SubmissionSchema, type Retrospective } from "./retrospective-report.js";
import type { RunSources } from "./run-sources.js";
import { eventPart, eventsPage, runSummary } from "./run-summary.js";
import { examineRun } from "./run-times.js";
import { EngineError, type RunRecord } from "./runs.js";
import { readShipped } from "./shipped.js";
import { partOf, shortened } from "./text.js";
import { runTurns, type TurnTool } from "./turn-loop.js";
import type { WorkspaceReader } from "./workspace-reader.js";

/** The Turns a Retrospective may take. One that has not submitted its findings by then has failed. */
export const RETROSPECTIVE_TURNS = 60;
/** From here on the model is told how many are left. */
const FEW_TURNS = 8;
const MAX_WORKFLOW = 20_000;
const MAX_SOURCES = 60;

/** A tool that checks its arguments itself: not every host does. What is wrong with them is its answer. */
function tool<S extends z.ZodType>(
  name: string,
  description: string,
  schema: S,
  run: (args: z.infer<S>) => string | Promise<string>,
): TurnTool {
  return {
    name,
    description,
    inputSchema: z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>,
    async run(args) {
      const parsed = schema.safeParse(args ?? {});
      if (!parsed.success) return { text: wrongArguments(parsed.error), isError: true };
      return { text: await run(parsed.data) };
    },
  };
}
const wrongArguments = (error: z.ZodError) =>
  `These arguments are not right: ${shortened(z.prettifyError(error), 2000)}`;

const part = {
  offset: z.number().optional().describe("The character to start from; 0 when left out"),
  limit: z.number().optional().describe("How many characters; 8000 when left out, 20000 at most"),
};

function lookups(record: RunRecord, sources: RunSources, reader: WorkspaceReader): TurnTool[] {
  const { events } = record;
  return [
    tool(
      "read_event",
      "Read one event of the Run, in full or in part. For text the model wrote, it gives the whole text.",
      z.object({ event: z.number().describe("The event's number"), ...part }),
      ({ event, ...rest }) => eventPart(events, event, rest),
    ),
    tool(
      "list_events",
      "List the Run's events in order, a line each, a page at a time.",
      z.object({
        from: z.number().optional().describe("The event to start from; 0 when left out"),
        limit: z.number().optional().describe("How many; 50 when left out, 100 at most"),
        containing: z.string().optional().describe("Only events that contain this text, whatever its case"),
      }),
      (args) => eventsPage(events, args),
    ),
    tool(
      "read_as_run",
      "Read the Workflow, a skill or an AGENTS.md file as the Run had it, in full or in part.",
      z.object({
        path: z.string().describe("A path from the list you were given; `workflow` for the Workflow"),
        ...part,
      }),
      ({ path, ...rest }) => {
        if (path === "workflow" && sources.workflow) return partOf(sources.workflow.text, "The Run's Workflow", rest);
        const file = sources.files.find((f) => f.path === path);
        return file ? partOf(file.text, `${path} as the Run had it`, rest) : `There is no "${path}" to read back.`;
      },
    ),
    tool(
      "read_file",
      "Read a text file of the Workspace as it is today, in full or in part.",
      z.object({ path: z.string().describe("Path relative to the Workspace"), ...part }),
      ({ path, ...rest }) => reader.read(path, rest),
    ),
    tool(
      "list_files",
      "List what a folder of the Workspace holds today, one level deep.",
      z.object({
        path: z.string().optional().describe("The folder, relative to the Workspace; its top when left out"),
        from: z.number().optional().describe("The entry to go on from, when a list says there are more"),
      }),
      ({ path, ...rest }) => reader.list(path ?? "", rest),
    ),
    tool(
      "search_files",
      "Search the Workspace's files as they are today for a text, whatever its case. Lists path:line: text.",
      z.object({
        text: z.string().describe("Plain text, not a pattern"),
        path: z.string().optional().describe("A folder or file to search in; all when left out"),
        from: z.number().optional().describe("The match to go on from, when a search says there are more"),
      }),
      ({ text, ...rest }) => reader.search(text, rest),
    ),
  ];
}

/** Whether a file is today what it was for the Run. */
async function today(reader: WorkspaceReader, path: string, text: string): Promise<string> {
  const now = await reader.text(path);
  return now === undefined ? "not there today" : now === text ? "the same today" : "changed since";
}

async function describeSources(record: RunRecord, sources: RunSources, reader: WorkspaceReader): Promise<string> {
  const { workflow, files, missing } = sources;
  const listed = await Promise.all(
    files
      .slice(0, MAX_SOURCES)
      .map(
        async ({ path, text, what }) =>
          `- ${shortened(path, 300)}: ${shortened(what, 300)}; ${text.length} characters; ${await today(reader, path, text)}`,
      ),
  );
  if (files.length > MAX_SOURCES) listed.push(`- and ${files.length - MAX_SOURCES} more AGENTS.md files`);
  // A Draft Run's is kept as Telemachus read it, not as the file was written.
  const now = !workflow?.file
    ? ""
    : record.draft
      ? ` Its file is \`${workflow.file}\`: compare it with today's.`
      : ` Its file is \`${workflow.file}\`, ${await today(reader, workflow.file, workflow.text)}.`;
  return [
    "# What the Run used",
    ...(missing.length
      ? [
          missing
            .map((m) => `- ${shortened(m, 1000)}`)
            .slice(0, MAX_SOURCES)
            .join("\n"),
        ]
      : []),
    ...(listed.length ? [`Read these with read_as_run, and today's with read_file:\n${listed.join("\n")}`] : []),
    ...(workflow
      ? [
          `The Workflow as the Run had it (\`workflow\` for read_as_run).${now}\n\n${shortened(workflow.text, MAX_WORKFLOW)}`,
        ]
      : []),
  ].join("\n\n");
}

export interface ExaminationRequest {
  catalog: ProviderCatalog;
  model: ResolvedModel;
  record: RunRecord;
  sources: RunSources;
  reader: WorkspaceReader;
  question?: string;
  signal: AbortSignal;
  /** Called as each Turn starts. */
  onTurn(turn: number): void;
}

/** Examines the Run. Rejects with an EngineError that says why when the model gave no findings. */
export async function examine(
  req: ExaminationRequest,
): Promise<Pick<Retrospective, "answer" | "findings" | "dropped" | "times" | "turns" | "usage">> {
  const { catalog, record, sources, reader, question, signal } = req;
  const run = examineRun(record.events);
  let turn = 0;
  const submit: TurnTool = {
    name: "submit_findings",
    description: "Submit what you found. Call it once: it ends the Retrospective.",
    inputSchema: z.toJSONSchema(SubmissionSchema, { io: "input" }) as Record<string, unknown>,
    endsStep: true,
    async run(args) {
      const parsed = SubmissionSchema.safeParse(args);
      const wrong = !parsed.success
        ? wrongArguments(parsed.error)
        : question && !parsed.data.answer
          ? "The asker's question is not answered: give an `answer`."
          : undefined;
      if (wrong) return { text: `${wrong} Call submit_findings again.`, isError: true };
      return { text: "Findings received.", endsStep: true, output: JSON.stringify(parsed.data) };
    },
  };
  const tools = lookups(record, sources, reader).map((lookup): TurnTool => ({
    ...lookup,
    async run(args) {
      const result = await lookup.run(args);
      const left = RETROSPECTIVE_TURNS - turn;
      if (left > FEW_TURNS) return result;
      return { ...result, text: `${result.text}\n\n[${left} Turns left: submit your findings before they run out.]` };
    },
  }));
  const spec = { provider: req.model.provider, model: req.model.model };
  const opening = [
    question
      ? `# The question\n\nThe one who asks for this Retrospective wants to know:\n\n${question}`
      : "No question was asked.",
    `You have ${RETROSPECTIVE_TURNS} Turns.`,
    runSummary(record, run),
    await describeSources(record, sources, reader),
  ].join("\n\n");
  const instructions = await readShipped("retrospective.md");
  signal.throwIfAborted();
  let result;
  try {
    result = await runTurns({
      // The Run's contents go to the Provider that was picked and nowhere else, whatever the shell asks of LangChain.
      host: catalog.adapterFor(spec, { langSmith: false }),
      model: spec,
      systemPrompt: instructions,
      opening: [opening],
      tools: [...tools, submit],
      turnLimit: RETROSPECTIVE_TURNS,
      // Not the Workspace: its files are read through the tools alone.
      cwd: tmpdir(),
      signal,
      emit: (event) => {
        if (event.type === "turn") req.onTurn((turn = event.turn));
      },
    });
  } catch (e) {
    signal.throwIfAborted();
    throw new EngineError("model-failed", e instanceof Error ? e.message : String(e));
  }
  if (result.limit) throw new EngineError("limit-reached", limitText(result.limit));
  if (result.output === undefined)
    throw new EngineError(
      "model-failed",
      `The model used all ${RETROSPECTIVE_TURNS} Turns without submitting findings.`,
    );
  const { answer, findings } = SubmissionSchema.parse(JSON.parse(result.output));
  const { inputTokens, outputTokens } = result.usage;
  return {
    ...(answer ? { answer } : {}),
    ...checkedFindings(run, findings),
    turns: result.turns,
    usage: { inputTokens, outputTokens, ...catalog.costOf(spec, result.usage) },
  };
}
