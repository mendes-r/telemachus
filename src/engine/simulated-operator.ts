/**
 * The Simulated Operator: a Model Profile that answers the Operator Questions of a Trial, in place of a person. It is
 * told the task the Trial was given and nothing else, and it is not an Agent: it has no tools.
 */
import { tmpdir } from "node:os";
import type { Benchmark } from "./benchmarks.js";
import type { ResolvedModel } from "./model-profile.js";
import { stepsOf } from "./model-profiles-file.js";
import { usabilityText, type Cost, type ProviderCatalog } from "./provider-catalog.js";
import { EngineError } from "./runs.js";
import { workflowOf, type Setup } from "./setup.js";
import { runTurns } from "./turn-loop.js";

/** How long the Simulated Operator has to answer one question. */
const TIMEOUT_MS = 120_000;

/** What the Simulated Operator is told. It stands in for the person who gave the task. */
const SYSTEM_PROMPT = `You are the person who asked for some work to be done, and you are answering a question from whoever is doing it. Answer as that person would: briefly, concretely, in plain text. If the task does not say what you would answer, say you have no preference, and do not invent details.`;

/**
 * What it is told of the task: the Run Inputs the work started with and, from the Reference Run the task was frozen from,
 * the questions it was asked and what the Designer answered.
 */
export function briefOf(
  inputs: Record<string, unknown>,
  asked: readonly { question: string; answer: string }[] = [],
): string {
  const given = Object.entries(inputs).map(([name, value]) => `${name}: ${value}`);
  const task =
    given.length > 0 ? `What you gave to start the work:\n${given.join("\n")}` : "You gave no more than the request.";
  if (asked.length === 0) return task;
  const earlier = asked.map(({ question, answer }) => `Question: ${question}\nYour answer: ${answer}`);
  return `${task}\n\nThe last time this work was done you were asked, and answered:\n\n${earlier.join("\n\n")}`;
}

/** The Simulated Operator could not answer. The Trial it was answering for fails for it, not for the Workflow. */
export class SimulatedOperatorFailed extends Error {}

/** Asks the Simulated Operator one question. Throws SimulatedOperatorFailed; never returns an empty answer. */
export async function askSimulatedOperator(
  catalog: Pick<ProviderCatalog, "adapterFor" | "costOf">,
  operator: ResolvedModel,
  brief: string,
  question: string,
  signal?: AbortSignal,
): Promise<{ text: string; cost: Cost }> {
  const spec = { provider: operator.provider, model: operator.model };
  try {
    const run = await runTurns({
      host: catalog.adapterFor(spec),
      model: spec,
      systemPrompt: `${SYSTEM_PROMPT}\n\n${brief}`,
      opening: [question],
      tools: [],
      turnLimit: 1,
      // Not the Trial repository: it is given the question and nothing else.
      cwd: tmpdir(),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
    });
    if (run.limit) throw new Error(`Stopped at a subscription limit: ${run.limit.reason}`);
    const text = run.output?.trim();
    if (!text) throw new Error("it gave no answer");
    return { text, cost: catalog.costOf(spec, run.usage) };
  } catch (e) {
    signal?.throwIfAborted();
    throw new SimulatedOperatorFailed(
      `The Simulated Operator could not answer: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** Whether any Step of a Setup's Workflow may ask an Operator Question. */
function asks(setup: Setup): boolean {
  const { source } = workflowOf(setup.files, setup.workflowFile);
  return (
    (stepsOf(source ?? "").doc?.toJS() as { steps?: { questions?: unknown }[] } | undefined)?.steps?.some(
      (s) => s?.questions === true,
    ) ?? false
  );
}

/**
 * What refuses a Benchmark Run for its Simulated Operator: a Step that may ask while the Benchmark names none, and one
 * that can't be asked here. Empty when no Step may ask.
 */
export async function operatorProblems(
  catalog: Pick<ProviderCatalog, "modelUsability">,
  benchmark: Pick<Benchmark, "simulatedOperator">,
  setups: Setup[],
): Promise<string[]> {
  if (!setups.some(asks)) return [];
  const { simulatedOperator } = benchmark;
  if (!simulatedOperator)
    return ["a Step may ask an Operator Question, and the Benchmark names no Simulated Operator to answer it"];
  const problem = usabilityText(await catalog.modelUsability(simulatedOperator, { fresh: true }));
  return problem ? [`Simulated Operator "${simulatedOperator.profile}" can't be asked: ${problem}`] : [];
}

export function checkOperator(problems: string[]): void {
  if (problems.length > 0)
    throw new EngineError("simulated-operator-required", `Nothing was run. ${problems.join("; ")}`, problems);
}
