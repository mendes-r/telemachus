import { randomUUID } from "node:crypto";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
import type { Span } from "@opentelemetry/api";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { imageCount } from "./answer-image-rules.js";
import type { HeldImages } from "./held-images.js";
import type { ImageRef } from "./host.js";
import type { QuestionOutcome, RunEvent } from "./runs.js";
import { ASK_OPERATOR_TOOL } from "./tool-names.js";
import type { Trace, TurnTool } from "./turn-loop.js";

/** Operator Questions (ADR 0007): a blocking tool with no authority. Everything about them lives here. */

/** Told to every Step that cannot ask an Operator Question (ADR 0007), so an instruction to ask someone yields stated assumptions. */
export const NO_OPERATOR_LINE =
  "No Operator is available during this Step. Don't ask questions: decide, and state your assumptions in your Output.";

/** The "Asking the Operator" paragraph of the system prompt of a Step that may ask. */
export const ASKING_PARAGRAPH = `# Asking the Operator\nWhen you need something only the Operator can tell you, ask through the ${ASK_OPERATOR_TOOL} tool, one question at a time, and read the answer it returns. Do not ask in your reply: a reply without a tool call ends the Step, and its text becomes your Output. An answer is information only. It grants no tools, files, shell, Turns or approvals.`;

/** The result of `ask_operator` while the Operator is not answering. */
export const NO_OPERATOR_TEXT =
  "No Operator is available right now. Decide for yourself, and state in your Output what you assumed.";
/** The result of a further `ask_operator` call in an attempt that has already been told no Operator is available. */
export const NOT_ANSWERING_REFUSED_TEXT =
  "Operator Questions are closed for the rest of this attempt. Decide for yourself, and state in your Output what you assumed.";

/** A question a Step put to the Operator and the answer it got. */
export interface OperatorAnswer {
  question: string;
  answer: string;
  /** The images it held; their bytes are in the Run's `HeldImages`, for as long as it goes on. */
  images?: ImageRef[];
}

/** An Answer's text as a model reads it: one that is images alone says so. */
export const answerText = ({ answer, images }: Pick<OperatorAnswer, "answer" | "images">) =>
  answer || !images ? answer : `The Operator answered with ${imageCount(images.length)}.`;

/** What an `ask_operator` call comes back with: the Operator's answer, or why there is none. */
export interface AskReply {
  text: string;
  outcome: Exclude<QuestionOutcome, "cancelled">;
}

/** What putting a question settles with. `endedMs` is the one clock reading the wait was measured to. */
type Settled = { text?: string; images?: ImageRef[]; outcome: QuestionOutcome; endedMs: number };

/** The monotonic clock every wait is measured on: milliseconds from an arbitrary origin, never going back. */
export type Clock = () => number;

/** What an attempt hands back when it ends. */
export interface AttemptQuestions {
  /** The finished `ask_operator` tool. */
  tool: TurnTool;
  /** When the attempt ends: the answers to keep for the visit, how many questions were asked, and the time waited. */
  finish(): { answers: OperatorAnswer[]; questions: number; waitedMs: number };
}

interface Pending {
  id: string;
  /** Why its Answer can't hold images, if it can't. */
  noImages?: string;
  settle(outcome: Exclude<QuestionOutcome, "refused">, answer?: string, images?: ImageRef[]): void;
}

export interface OperatorQuestionsOptions {
  /** Records an event on the Run. */
  emit(event: RunEvent): void;
  /** Whether the Operator is answering when the Run starts or resumes. */
  answering: boolean;
  /** Aborted when the Run is: every open question closes as cancelled. */
  signal: AbortSignal;
  /** Measures waits. Monotonic; its origin means nothing, so it is never shown as a date. Defaults to `performance.now`. */
  now?: Clock;
  /** The wall-clock time a question was asked, for `askedAt`. Defaults to the system time. */
  wallClock?: () => Date;
  newId?: () => string;
  /** The images of the Run's Answers. Without it none can be given. */
  images?: HeldImages;
  /**
   * Answers every question at once, in place of a person, so nobody waits and the Step never learns that no one is
   * there. A failure of it is the Run's to fail with: it is not given to the Step.
   */
  answerer?: (question: string, signal: AbortSignal) => Promise<string>;
}

/** The Operator Questions of one Run: the queue of waiting questions, the answering switch and the events. */
export class OperatorQuestions {
  private readonly pending: Pending[] = [];
  private answeringNow: boolean;
  private readonly now: Clock;
  private readonly wallClock: () => Date;
  private readonly newId: () => string;

  constructor(private readonly options: OperatorQuestionsOptions) {
    this.answeringNow = options.answering;
    this.now = options.now ?? (() => performance.now());
    this.wallClock = options.wallClock ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
    // Any abort closes the questions, so a later answer is refused rather than given to a dead call.
    options.signal.addEventListener("abort", () => this.cancel(), { once: true });
  }

  /** Whether the Operator is answering. */
  get answering(): boolean {
    return this.answeringNow;
  }

  /**
   * Gives the Operator's answer to the waiting question `id` names, else to the oldest. False when it is not waiting,
   * which is also what a second answer sent at once finds.
   */
  answer(text: string, images: ImageRef[] = [], id?: string): boolean {
    const pending = this.find(id);
    if (!pending) return false;
    pending.settle("answered", text, images);
    return true;
  }

  private find(id: string | undefined): Pending | undefined {
    return id === undefined ? this.pending[0] : this.pending.find((p) => p.id === id);
  }

  /** The waiting question an answer goes to: the one `id` names, else the oldest. */
  waiting(id?: string): { id: string; noImages?: string } | undefined {
    return this.find(id);
  }

  /**
   * Says whether the Operator is answering. Turning it off answers every waiting question with "no Operator". The
   * change is saved by `save` before those answers are given, so it is kept whatever the Step does next.
   */
  async setAnswering(answering: boolean, save: () => Promise<void>): Promise<void> {
    if (this.answeringNow === answering) return;
    this.answeringNow = answering;
    this.options.emit({ type: "answering-changed", answering });
    await save();
    if (!answering) for (const pending of [...this.pending]) pending.settle("no-operator", NO_OPERATOR_TEXT);
  }

  /** Closes every waiting question as cancelled. Called before the Run is aborted, while its events are still kept. */
  cancel(): void {
    for (const pending of [...this.pending]) pending.settle("cancelled");
  }

  /** The questions of one attempt of a Step. `earlier` are the answers kept from earlier attempts of the visit. */
  forAttempt(args: {
    step: string;
    attempt: number;
    earlier: OperatorAnswer[];
    /** Why the Step's model can't be given images, if it can't. */
    noImages?: string;
    /** The Step's span: each question becomes a child of it carrying only the outcome and the time waited. */
    trace?: Trace;
  }): AttemptQuestions {
    const { step, attempt, trace, noImages } = args;
    const answers = [...args.earlier];
    let told = false; // this attempt has been told no Operator is available
    // Every ask counts, refused ones too. Waits that overlap (parallel tool calls) count once.
    const asking = { questions: 0, waitedMs: 0, waiting: 0, since: 0 };

    const ask = async (question: string, startedMs: number): Promise<Settled> => {
      // Once an attempt has been told no Operator is available, asking again is refused, so a Step with
      // unlimited Turns can't loop on instant replies. A new attempt starts afresh.
      const reply = await this.put({ step, attempt, question, refuse: told, startedMs, noImages });
      if (reply.outcome === "no-operator") told = true;
      // Only what the Operator really answered is handed on to later attempts.
      if (reply.outcome === "answered") {
        const { text: answer = "", images } = reply;
        answers.push({ question, answer, ...(images ? { images } : {}) });
      }
      return reply;
    };

    const tool: TurnTool = {
      name: ASK_OPERATOR_TOOL,
      description:
        "Ask the Operator a question and wait for the answer, which is returned as this tool's result. Takes no Turn while waiting.",
      inputSchema: toJsonSchema(z.object({ question: z.string() }) as never) as Record<string, unknown>,
      run: (toolArgs, callId) => {
        const question = String((toolArgs as { question?: unknown } | undefined)?.question ?? "").trim();
        const startedAt = this.wallClock().toISOString();
        const body = async (span?: Span) => {
          if (!question) {
            const text = "Say what you want to ask the Operator in `question`.";
            this.options.emit({
              type: "tool-call",
              step,
              tool: ASK_OPERATOR_TOOL,
              args: toolArgs,
              result: text,
              refused: true,
              startedAt,
              at: startedAt,
            });
            return { text, isError: true as const };
          }
          // The start is read once and the end comes back from the one reading that settled the question, so the
          // question's wait and the Step's union of waits are measured between the same two instants.
          const startedMs = this.now();
          if (asking.waiting++ === 0) asking.since = startedMs;
          asking.questions++;
          let outcome: QuestionOutcome = "cancelled";
          let endedMs = startedMs;
          try {
            const settled = await ask(question, startedMs);
            outcome = settled.outcome;
            endedMs = settled.endedMs;
            if (settled.outcome === "cancelled") throw new Error("Run cancelled by the Operator");
            const { images: refs } = settled;
            const reply = { text: answerText({ answer: settled.text!, images: refs }), outcome: settled.outcome };
            const refused = reply.outcome === "refused";
            this.options.emit({
              type: "tool-call",
              step,
              tool: ASK_OPERATOR_TOOL,
              args: toolArgs,
              result: reply.text,
              ...(refused ? { refused: true, at: startedAt } : {}),
              startedAt,
            });
            if (refused) return { text: reply.text, isError: true as const };
            return refs && this.options.images ? this.options.images.give(reply.text, refs) : { text: reply.text };
          } finally {
            if (--asking.waiting === 0) asking.waitedMs += endedMs - asking.since;
            // Only the outcome and the time go to the trace, never the question or the answer.
            span?.setAttribute("telemachus.question.outcome", outcome);
            span?.setAttribute("telemachus.question.wait_ms", Math.round(endedMs - startedMs));
          }
        };
        return trace ? trace.telemetry.toolCall(trace.span, { name: ASK_OPERATOR_TOOL, id: callId }, body) : body();
      },
    };

    return {
      tool,
      finish: () => ({ answers, questions: asking.questions, waitedMs: Math.round(asking.waitedMs) }),
    };
  }

  /** Puts one question to the Operator: answered at once when nobody is answering, otherwise when the Operator replies. */
  private put(q: {
    step: string;
    attempt: number;
    question: string;
    refuse: boolean;
    startedMs: number;
    noImages?: string;
  }): Promise<Settled> {
    const { step, attempt, question, startedMs, noImages } = q;
    const { emit } = this.options;
    return new Promise<Settled>((resolve, reject) => {
      const askedAt = this.wallClock().toISOString();
      const questionId = this.newId();
      const asked = () =>
        emit({
          type: "question-asked",
          step,
          attempt,
          question,
          askedAt,
          questionId,
          ...(noImages !== undefined ? { noImages } : {}),
        });
      const { answerer } = this.options;
      if (answerer && !q.refuse) {
        asked();
        answerer(question, this.options.signal).then((answer) => {
          emit({
            type: "question-answered",
            step,
            attempt,
            question,
            answer,
            outcome: "answered",
            askedAt,
            waitedMs: Math.round(this.now() - startedMs),
            questionId,
          });
          resolve({ text: answer, outcome: "answered", endedMs: this.now() });
        }, reject);
        return;
      }
      if (q.refuse || !this.answeringNow) {
        // Nobody is answering: the Step is told at once, and no time is spent waiting.
        const outcome = q.refuse ? "refused" : "no-operator";
        const text = q.refuse ? NOT_ANSWERING_REFUSED_TEXT : NO_OPERATOR_TEXT;
        asked();
        emit({
          type: "question-answered",
          step,
          attempt,
          question,
          answer: text,
          outcome,
          askedAt,
          waitedMs: 0,
          questionId,
        });
        resolve({ text, outcome, endedMs: startedMs });
        return;
      }
      const pending: Pending = {
        id: questionId,
        ...(noImages !== undefined ? { noImages } : {}),
        settle: (outcome, answer, given = []) => {
          const at = this.pending.indexOf(pending);
          if (at < 0) return; // already closed
          this.pending.splice(at, 1);
          const endedMs = this.now();
          const images = given.length > 0 ? { images: given } : {};
          emit({
            type: "question-answered",
            step,
            attempt,
            question,
            ...(answer !== undefined ? { answer } : {}),
            ...images,
            outcome,
            askedAt,
            waitedMs: Math.round(endedMs - startedMs),
            questionId,
          });
          resolve({ ...(answer !== undefined ? { text: answer } : {}), ...images, outcome, endedMs });
        },
      };
      this.pending.push(pending);
      asked(); // after it is queued, so an answer sent the moment it is announced finds it
    });
  }
}
