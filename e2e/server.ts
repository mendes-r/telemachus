// Test-only entry: serves the built UI over a fixture Workspace, with the scripted fake model (no API keys).
import { AIMessage, AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { GUIDE_OPENING } from "../src/engine/guide.js";
import { BenchmarkBranch } from "../src/engine/benchmark-branch.js";
import { openEngine, openEnvironment, type SessionRequest } from "../src/engine/index.js";
import { createApp } from "../src/server/app.js";
import { FakeHost } from "../test/support/fake-host.js";
import { createFixtureWorkspace } from "../test/support/fixture-workspace.js";
import { ScriptedChatModel } from "../test/support/scripted-chat-model.js";
import { StreamingChatModel, untilAborted } from "../test/support/streaming-chat-model.js";

const ws = createFixtureWorkspace({
  // The Guide's tests rely on the first being usable, and on Copilot being signed out.
  ".telemachus/model-profiles.yaml": `
default: haiku
profiles:
  - { name: haiku, provider: anthropic, model: fake-haiku }
  - { name: slow, provider: anthropic, model: fake-claude }
  - { name: sonnet, provider: claude-code, model: fake-sonnet }
  - { name: locked, provider: copilot, model: gpt-5-mini }
  - { name: grading, provider: anthropic, model: m-judge }
  - { name: examiner, provider: anthropic, model: m-examiner }
`,
  ".claude/skills/house-style/SKILL.md": `---
name: house-style
description: How we write
---

Write short sentences.
`,
  ".telemachus/workflows/bounded.yaml": `
name: Bounded
steps:
  - { id: plan, instruction: Plan., model: { name: m-bounded } }
  - { id: build, instruction: Build., model: { name: m-bounded } }
transitions:
  - { from: plan, to: build }
contextBounds:
  - { id: shared, name: Shared plan, steps: [plan, build] }
`,
  ".telemachus/workflows/sharing.yaml": `
name: Sharing
steps:
  - { id: one, instruction: One., model: { name: m } }
  - { id: two, instruction: Two., model: { name: m } }
  - { id: three, instruction: Three., model: { name: m } }
transitions:
  - { from: one, to: two }
  - { from: two, to: three }
`,
  ".telemachus/workflows/remodel.yaml": `
name: Remodel
steps:
  - { id: plan, instruction: Plan., model: { name: m } }
  - { id: build, instruction: Build., model: { name: other } }
transitions:
  - { from: plan, to: build }
contextBounds:
  - { id: shared, steps: [plan, build] }
`,
  // Its first Step has a Kept Context, and is sent back to once.
  ".telemachus/workflows/remembering.yaml": `
name: Remembering
steps:
  - { id: draft, instruction: Draft it., keepsContext: true, questions: true, model: { name: m-remembers } }
  - id: review
    instruction: Review it.
    model: { name: m-reviews }
    output: { fields: [{ name: verdict, type: choice, options: [pass, revise] }] }
    decidedBy: verdict
  - { id: publish, instruction: Publish it., model: { name: m-remembers } }
transitions:
  - { from: draft, to: review }
  - { from: review, to: draft, when: [revise] }
  - { from: review, to: publish, when: [pass] }
`,
  // The same loop, around a Context Bound with a Kept Context.
  ".telemachus/workflows/together.yaml": `
name: Together
steps:
  - { id: plan, instruction: Plan it., model: { name: m } }
  - { id: write, instruction: Write it., model: { name: m } }
  - id: check
    instruction: Check it.
    model: { name: m }
    output: { fields: [{ name: verdict, type: choice, options: [pass, revise] }] }
    decidedBy: verdict
  - { id: ship, instruction: Ship it., model: { name: m } }
transitions:
  - { from: plan, to: write }
  - { from: write, to: check }
  - { from: check, to: plan, when: [revise] }
  - { from: check, to: ship, when: [pass] }
contextBounds:
  - { id: shared, name: Shared plan, steps: [plan, write], keepsContext: true }
`,
  ".telemachus/workflows/approved.yaml": `
name: Approved
steps:
  - { id: draft, instruction: Draft., model: { name: m } }
  - { id: publish, instruction: Publish., model: { name: m } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
  // Its first model reasons until the test has seen enough, and an approval follows.
  ".telemachus/workflows/reasoned.yaml": `
name: Reasoned
steps:
  - { id: draft, instruction: Think first., model: { name: m-reasons } }
  - { id: publish, instruction: Publish., model: { name: m-reasons } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
  // Its model answers with an Output that does not match its fields, and the Step pauses the Run when it runs out of attempts.
  ".telemachus/workflows/stuck.yaml": `
name: Stuck
maxAttempts: 1
steps:
  - id: a
    instruction: Extract.
    model: { name: m-stuck }
    output: { fields: [{ name: title, type: text }] }
  - { id: b, instruction: Use it., model: { name: m } }
transitions:
  - { from: a, to: b }
`,
  // Its Step asks the Operator a question and waits for the answer.
  ".telemachus/workflows/asking.yaml": `
name: Asking
steps:
  - { id: only, instruction: Ask first., questions: true, model: { provider: claude-code, name: m } }
`,
  // Its Step asks for a screenshot, then waits for approval, so that the Run is unfinished once it is answered.
  ".telemachus/workflows/shown.yaml": `
name: Shown
steps:
  - { id: look, instruction: Look first., questions: true, model: { provider: claude-code, name: m } }
  - { id: fix, instruction: Fix it., model: { name: m-shown } }
transitions:
  - { from: look, to: fix, guard: { type: operator-approval } }
`,
  // Two Steps: the first loads a skill and finishes, the second asks a question, for the Run panel.
  ".telemachus/workflows/panelled.yaml": `
name: Panelled
steps:
  - { id: outline, instruction: Panel outline., skills: { required: [house-style] }, model: { provider: claude-code, name: m } }
  - { id: write, instruction: Panel write., questions: true, model: { provider: claude-code, name: m } }
transitions:
  - { from: outline, to: write }
`,
  // Declares a Run Input, asked for before it starts.
  ".telemachus/workflows/inputs.yaml": `
name: Inputs
inputs:
  - { name: version, type: string, required: true }
steps:
  - { id: only, instruction: Release it., model: { provider: claude-code, name: m } }
`,
  // Benchmarked: its model writes the Run Input to answer.txt, which the Benchmark Case's Grader reads.
  ".telemachus/workflows/answer.yaml": `
name: Answer
inputs:
  - { name: text, type: string }
steps:
  - { id: write, instruction: Write the file., model: { name: m-bench }, files: { write: true } }
`,
  // Benchmarked with a judge: the same, graded by the judge named in its Benchmark.
  ".telemachus/workflows/judged.yaml": `
name: Judged
inputs:
  - { name: text, type: string }
steps:
  - { id: write, instruction: Write the file., model: { name: m-bench }, files: { write: true } }
`,
  // No Run Inputs, and a model of its own: started as a Reference Run.
  ".telemachus/workflows/plain.yaml": `
name: Plain
steps:
  - { id: only, instruction: Do it., model: { name: m-plain } }
`,
  // Three Parallel Paths: one writes a file and needs approval, one asks, and one works until the test says so.
  ".telemachus/workflows/reviewed.yaml": `
name: Reviewed
steps:
  - { id: triage, instruction: Sort it., model: { name: m-reviewed } }
  - { id: security, instruction: Review its security., model: { name: m-reviewed }, files: { write: true } }
  - { id: style, instruction: Review its style., questions: true, model: { name: m-reviewed } }
  - { id: tests, instruction: Test it., model: { name: m-reviewed } }
  - { id: report, instruction: Report on it., model: { name: m-reviewed } }
transitions:
  - { from: triage, to: security }
  - { from: triage, to: style }
  - { from: triage, to: tests }
  - { from: security, to: report, guard: { type: operator-approval } }
  - { from: style, to: report }
  - { from: tests, to: report }
layout:
  triage: { x: 0, y: 160 }
  security: { x: 400, y: 0 }
  style: { x: 400, y: 160 }
  tests: { x: 400, y: 320 }
  report: { x: 800, y: 160 }
`,
  // Its subscription Provider reaches its limit once.
  ".telemachus/workflows/limited.yaml": `
name: Limited
steps:
  - { id: only, instruction: Work., model: { provider: claude-code, name: m } }
`,
});
writeFileSync(join(tmpdir(), "telemachus-e2e-workspace.txt"), ws.dir);

// Two Benchmarks on the Benchmarks branch, of the Workflows Answer and Judged: one Case each, starting from the commit
// the Workspace is at, graded by a command and by a judge.
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: ws.dir, encoding: "utf8" });
const start = git("rev-parse", "HEAD").trim();
await new BenchmarkBranch(ws.dir).write(
  {
    put: {
      "judged/settings.yaml": "judges: [grading]\n",
      "judged/cases/forty-two.yaml": `commit: ${start}\ninputs: { text: "42" }\ngrader: { type: judge, rubric: The answer is 42. }\n`,
      "limited/cases/one.yaml": `commit: ${start}\ngrader: { type: command, run: "true" }\n`,
      "answer/settings.yaml": "# Settings of a Benchmark.\n",
      "answer/cases/forty-two.yaml": `commit: ${start}\ninputs: { text: "42" }\ngrader: { type: command, run: sh check.sh }\n`,
      "answer/cases/forty-two/check.sh": 'test "$(cat answer.txt)" = 42\n',
    },
  },
  "Add the Benchmarks",
);

// The Cases above were frozen here, so their Reference Runs' results are on this machine.
git("update-ref", "refs/telemachus/cases/forty-two/result", start);

// The remote the Benchmarks are shared with: a bare repository that already holds a teammate's copy of the branch,
// with a Case of a Workflow of their own.
const remote = mkdtempSync(join(tmpdir(), "telemachus-e2e-remote-"));
execFileSync("git", ["init", "--bare", "-b", "main", remote]);
const teammate = createFixtureWorkspace({});
await new BenchmarkBranch(teammate.dir).write(
  {
    put: {
      "release-notes/settings.yaml": "# Settings of a Benchmark.\n",
      "release-notes/cases/notes-for-two.yaml": `commit: ${"a".repeat(40)}\ninputs: {}\ngrader: { type: judge, rubric: Names the release. }\n`,
    },
  },
  "A teammate's Case",
);
execFileSync("git", ["push", "-q", remote, "telemachus/benchmarks"], { cwd: teammate.dir });
teammate.cleanup();
git("remote", "add", "origin", remote);
writeFileSync(join(tmpdir(), "telemachus-e2e-remote.txt"), remote);

const model = new ScriptedChatModel([new AIMessage("Draft v1"), new AIMessage("published")]);
const fixed = new ScriptedChatModel([new AIMessage("Fixed.")]);
const plain = new ScriptedChatModel([new AIMessage("Done.")]);
const bounded = new ScriptedChatModel([new AIMessage("The plan."), new AIMessage("The build.")]);
const remembers = new ScriptedChatModel(["Draft 1.", "Draft 2.", "Published."].map((text) => new AIMessage(text)));
const reviews = new ScriptedChatModel(
  ["revise", "pass"].map(
    (verdict) => new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { verdict }, id: "v" }] }),
  ),
);
const stuck = new ScriptedChatModel([
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args: { title: 42 }, id: "t" }] }),
]);
const limited = new FakeHost(
  [
    { limit: { reason: "Five-hour limit reached", resetsAt: "2030-01-01T10:00:00.000Z" } },
    { text: "Done after the reset." },
  ],
  // Asked of the claude-code host as a whole, which this one stands for.
  { seesImages: true },
);
const asking = new FakeHost([
  { calls: [{ name: "ask_operator", args: { question: "Which version should the notes name?" } }] },
  { text: "Notes name the answer." },
]);
const shown = new FakeHost([
  { calls: [{ name: "ask_operator", args: { question: "What does the page look like?" } }] },
  { text: "The page is **red**." },
]);
// One script per Run of the Panelled Workflow, and two tests run it.
const panelled = new FakeHost(
  Array.from({ length: 2 }, () => [
    { text: "The outline." },
    { calls: [{ name: "ask_operator", args: { question: "Which tone?" } }] },
    { text: "Written plainly." },
  ]).flat(),
);
const inputs = new FakeHost([{ text: "Released." }]);
// The Guide on claude-code: its first question hits the limit, and the next try is answered.
const guideOnClaude = new FakeHost([{ limit: { reason: "Weekly limit reached" } }, { text: "Open the Outline band." }]);
// The Guide on an API Provider says how many questions it was shown, so a follow-up can be seen to carry the earlier.
// Asked what the open Workflow is called, it says the name of the draft it was given.
const guideModel = new ScriptedChatModel(
  Array.from({ length: 10 }, () => (messages: BaseMessage[]) => {
    if (String(messages.at(-1)!.content).includes("What is it called?")) {
      const name = String(messages[0]!.content).match(/^name: (.*)$/m)?.[1];
      return new AIMessage(`The draft is called ${name}.`);
    }
    const asked = String(messages.at(-1)!.content).match(/^Designer: /gm)?.length ?? 1;
    return new AIMessage(`Guide answer after ${asked} question${asked === 1 ? "" : "s"}.`);
  }),
);
// The Guide on "fake-claude" writes as it goes. Asked to write slowly, it never finishes by itself; asked anything
// else, it says how many of those calls have been ended, so a stopped call can be seen to have really stopped.
let cutOff = 0;
const slowGuide = new StreamingChatModel(async function* (messages, signal) {
  const asked = String(messages.at(-1)!.content);
  if (!/slowly[^\n]*(\n\nAnswer my last message\.)?$/.test(asked)) return yield `Calls cut off: ${cutOff}.`;
  yield "First, open the Outline.";
  await untilAborted(signal);
  cutOff++;
});
// Reasons, a paragraph at a time, until the test writes the file that says it has seen enough.
const enough = join(tmpdir(), "telemachus-e2e-enough.txt");
rmSync(enough, { force: true });
const reasons = new StreamingChatModel(async function* (messages, signal) {
  if (!JSON.stringify(messages).includes("Think first.")) {
    yield { reasoning: "Ready to publish." };
    return yield "Published it.";
  }
  for (let n = 1; !existsSync(enough) && !signal.aborted; n++) {
    yield { reasoning: `Thought ${n}, at some length.\n\n` };
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  yield { reasoning: "The last thought." };
  yield "The draft.";
});
// Every Step of the Reviewed Workflow, told apart by its instruction. Testing goes on until the test writes the file.
const tested = join(tmpdir(), "telemachus-e2e-tested.txt");
rmSync(tested, { force: true });
const reviewed = new StreamingChatModel(async function* (messages, signal) {
  const told = JSON.stringify(messages);
  // Long enough for the timeline to have something to show.
  const pause = () => new Promise((resolve) => setTimeout(resolve, 600));
  await pause();
  const result = messages.at(-1)!.getType() === "tool";
  if (told.includes("Review its security.")) {
    if (!result) return yield { call: { name: "write_file", args: { path: "security.md", content: "No holes.\n" } } };
    return yield "The change is safe.";
  }
  if (told.includes("Review its style.")) {
    if (!result) return yield { call: { name: "ask_operator", args: { question: "Which style guide applies?" } } };
    await pause();
    return yield "It follows the guide.";
  }
  if (told.includes("Test it.")) {
    yield "Running the tests. ";
    while (!existsSync(tested) && !signal.aborted) await new Promise((resolve) => setTimeout(resolve, 50));
    return yield "They pass.";
  }
  yield told.includes("Report on it.") ? "All three reviews are done." : "Three reviews are needed.";
});
// Makes Retrospectives of the Runs of Answer: it looks up the call that wrote the file, waits until the test writes the
// file that says so, and submits one finding that rests on it.
const examined = join(tmpdir(), "telemachus-e2e-examined.txt");
rmSync(examined, { force: true });
const calling = (name: string, args: Record<string, unknown>) =>
  new AIMessage({ content: "", tool_calls: [{ id: name, name, args, type: "tool_call" }] });
const examiner = new ScriptedChatModel(
  Array.from({ length: 20 }, () => async (messages: BaseMessage[]) => {
    const found = messages.at(-1)!;
    if (found.getType() !== "tool") return calling("list_events", { containing: "answer.txt" });
    while (!existsSync(examined)) await new Promise((resolve) => setTimeout(resolve, 50));
    const event = Number(/^\D*(\d+).*write_file/m.exec(String(found.content))?.[1]);
    return calling("submit_findings", {
      answer: "The Step was told what to write, but not where.",
      findings: [
        {
          title: "The Step had to choose the file itself",
          effect: "cost",
          cause: "Its instruction is `Write the file.`, which names none.",
          certainty: "likely",
          evidence: [{ event, shows: "It wrote answer.txt" }],
          belongs: "workflow",
          place: "Step write",
          change: "Name the file in the instruction.",
          replacement: { old: "Write the file.", new: "Write the answer to answer.txt." },
        },
      ],
    });
  }),
);
const startLimited = limited.startSession.bind(limited);
const claudeCode = Object.assign(limited, {
  // The Asking Workflow gets its own script; every other Workflow runs on the limit script.
  startSession: (request: SessionRequest) =>
    request.systemPrompt.startsWith(GUIDE_OPENING)
      ? guideOnClaude.startSession(request)
      : request.systemPrompt.includes("Ask first.")
        ? asking.startSession(request)
        : request.systemPrompt.includes("Look first.")
          ? shown.startSession(request)
          : request.systemPrompt.includes("Release it.")
            ? inputs.startSession(request)
            : request.systemPrompt.includes("Panel ")
              ? panelled.startSession(request)
              : startLimited(request),
  status: async () => ({
    models: [
      { id: "fake-opus", name: "Fake Opus" },
      { id: "fake-sonnet", name: "Fake Sonnet" },
    ],
  }),
});
const copilot = Object.assign(new FakeHost([]), {
  status: async () => ({ problem: "Copilot is not signed in. Run `gh auth login`.", models: [] }),
});
// The API Providers' model lists: Anthropic answers, Ollama is down.
const lists = async (url: string | URL | Request) => {
  if (String(url).includes("api.anthropic.com"))
    return Response.json({ data: [{ id: "fake-haiku", display_name: "Fake Haiku" }, { id: "fake-claude" }] });
  throw new Error("connection refused");
};
// This machine's Connections, kept apart from the real ones.
const home = mkdtempSync(join(tmpdir(), "telemachus-e2e-home-"));
const bench = new ScriptedChatModel(
  Array.from(
    { length: 50 },
    () => (messages: BaseMessage[]) =>
      messages.at(-1)!.getType() === "tool"
        ? new AIMessage("done")
        : new AIMessage({
            content: "",
            tool_calls: [
              { id: "w", name: "write_file", args: { path: "answer.txt", content: "42" }, type: "tool_call" },
            ],
          }),
  ),
);
const judge = new ScriptedChatModel(
  Array.from(
    { length: 10 },
    () =>
      new AIMessage({
        content: "",
        tool_calls: [
          { id: "g", name: "extract", args: { reasoning: "It is 42.", verdict: "pass" }, type: "tool_call" },
        ],
      }),
  ),
);
const engine = await openEngine({
  fetch: lists as typeof fetch,
  hosts: { "claude-code": claudeCode, copilot },
  workspaceDir: ws.dir,
  environment: openEnvironment({
    workspaceDir: ws.dir,
    settingsFile: join(home, "settings.json"),
    shell: { ANTHROPIC_API_KEY: "k", AZURE_OPENAI_API_KEY: "k" },
  }),
  chatModelFactory: (spec) =>
    ({
      "m-bench": bench,
      "m-judge": judge,
      "m-examiner": examiner,
      "m-stuck": stuck,
      "m-bounded": bounded,
      "m-remembers": remembers,
      "m-reviews": reviews,
      "m-reviewed": reviewed,
      "m-plain": plain,
      "m-shown": fixed,
      "m-reasons": reasons,
      "fake-haiku": guideModel,
      "fake-claude": slowGuide,
    })[spec.model] ?? model,
});
const app = createApp(engine);
const root = join(process.cwd(), "dist", "ui");
app.use("/*", serveStatic({ root: "dist/ui" }));
app.get("*", (c) => c.html(readFileSync(join(root, "index.html"), "utf8")));

const port = Number(process.env.PORT ?? 4173);
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () =>
  console.log(`e2e server on ${port}, Workspace ${ws.dir}`),
);
const stop = () =>
  server.close(() => {
    ws.cleanup();
    rmSync(home, { recursive: true, force: true });
    rmSync(remote, { recursive: true, force: true });
    process.exit(0);
  });
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
