import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { createApp } from "../../src/server/app.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { flow } from "../support/flow.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
// Wait until no Run is in flight, so cleanup does not race a final atomic write.
afterEach(async () => {
  await engine?.idle();
  engine = undefined;
  ws?.cleanup();
});

async function setup() {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/a.yaml": `
name: Approved
steps:
  - { id: draft, instruction: Draft., model: { name: m } }
  - { id: publish, instruction: Publish., model: { name: m } }
transitions:
  - { from: draft, to: publish, guard: { type: operator-approval } }
`,
  });
  const model = new ScriptedChatModel([
    new AIMessage("Draft v1"),
    new AIMessage("Draft v2"),
    new AIMessage("published"),
  ]);
  engine = await openEngine({ workspaceDir: ws.dir, env: { ANTHROPIC_API_KEY: "k" }, chatModelFactory: () => model });
  const app = createApp(engine);
  const started = await app.request("/api/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workflowId: "a" }),
  });
  const { id } = (await started.json()) as { id: string };
  return { app, id, engine };
}
const post = (app: ReturnType<typeof createApp>, path: string, body?: unknown) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
const waitFor = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 200 && !(await check()); i++) await new Promise((r) => setTimeout(r, 25));
};
const status = async (app: ReturnType<typeof createApp>, id: string) =>
  ((await (await app.request(`/api/runs/${id}`)).json()) as { status: string }).status;

it("lists pending approvals, approves, and rejects with a comment over HTTP", async () => {
  const { app, id } = await setup();
  await waitFor(async () => (await status(app, id)) === "paused");

  const pending = (await (await app.request("/api/approvals")).json()) as {
    runId: string;
    step: string;
    output: string;
  }[];
  expect(pending).toMatchObject([{ runId: id, step: "draft", output: "Draft v1", workflowName: "Approved" }]);

  expect((await post(app, `/api/runs/${id}/reject`, {})).status).toBe(400); // a comment is required
  expect((await post(app, `/api/runs/${id}/reject`, { comment: "Shorter" })).status).toBe(202);
  await waitFor(
    async () =>
      ((await (await app.request("/api/approvals")).json()) as { output: string }[])[0]?.output === "Draft v2",
  );
  expect(await (await app.request("/api/approvals")).json()).toMatchObject([{ output: "Draft v2" }]);

  expect((await post(app, `/api/runs/${id}/approve`)).status).toBe(202);
  await waitFor(async () => (await status(app, id)) === "succeeded");
  expect(await (await app.request("/api/approvals")).json()).toEqual([]);
  expect((await post(app, `/api/runs/${id}/approve`)).status).toBe(409);
  expect((await post(app, `/api/runs/nope/approve`)).status).toBe(404);
});

it("cancels a paused Run over HTTP", async () => {
  const { app, id } = await setup();
  await waitFor(async () => (await status(app, id)) === "paused");
  const res = await post(app, `/api/runs/${id}/cancel`);
  expect(res.status).toBe(200);
  expect(await status(app, id)).toBe("cancelled");
  expect((await post(app, `/api/runs/${id}/cancel`)).status).toBe(409);
});

it("an event stream opened after a resume keeps streaming until the Run pauses or ends again", async () => {
  const { app, id } = await setup();
  await waitFor(async () => (await status(app, id)) === "paused");
  await post(app, `/api/runs/${id}/approve`);
  const body = await (await app.request(`/api/runs/${id}/events`)).text(); // ends when the Run finishes
  const types = body
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => JSON.parse(l.slice(5)).type);
  expect(types.at(-1)).toBe("run-finished");
  expect(types).toContain("approval-decided");
});

it("says which of several waiting Steps is meant, and streams on while another path works", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/p.yaml": flow("a b c e d", ["a b", "a c", "a e", "b d", "c d", "e d"])
      .replace("from: b, to: d", "$&, guard: { type: operator-approval }")
      .replace("from: c, to: d", "$&, guard: { type: operator-approval }"),
  });
  let go!: () => void;
  const reached = new Promise<void>((resolve) => (go = resolve));
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: ({ model }) =>
      new ScriptedChatModel([model === "m-e" ? () => reached.then(() => new AIMessage("E")) : new AIMessage(model)]),
  });
  const app = createApp(engine);
  const { id } = (await (await post(app, "/api/runs", { workflowId: "p" })).json()) as { id: string };
  const stream = (async () => (await app.request(`/api/runs/${id}/events`)).text())();
  const pending = async () => (await (await app.request("/api/approvals")).json()) as { step: string }[];
  await waitFor(async () => (await pending()).length === 2);
  expect(await status(app, id)).toBe("running");
  const refused = await post(app, `/api/runs/${id}/approve`);
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "step-required" });
  expect((await post(app, `/api/runs/${id}/approve`, { step: "c" })).status).toBe(202);
  expect((await pending()).map((p) => p.step)).toEqual(["b"]);
  expect((await post(app, `/api/runs/${id}/reject`, { step: "c", comment: "No" })).status).toBe(409);
  go();
  // The stream went on past the pauses of single paths: it ends once the Run is paused.
  expect(await stream).toMatch(/"paths-stopped"[^\n]*\n\n$/);
  expect(await status(app, id)).toBe("paused");
  expect((await post(app, `/api/runs/${id}/approve`, { step: "b" })).status).toBe(202);
  await waitFor(async () => (await status(app, id)) === "succeeded");
});

it("gives an answer to the question it names, and shows what a path kept of a Run that ended before joining", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/p.yaml": flow("a b c d", ["a b", "a c", "b d", "c d"], {
      b: "questions: true, files: { write: true }",
      c: "questions: true",
    }),
  });
  const call = (name: string, args: Record<string, unknown>) =>
    new AIMessage({ content: "", tool_calls: [{ name, args, id: name, type: "tool_call" }] });
  const scripts: Record<string, () => ScriptedChatModel> = {
    "m-b": () =>
      new ScriptedChatModel([
        call("write_file", { path: "b.txt", content: "B\n" }),
        call("ask_operator", { question: "From b?" }),
      ]),
    "m-c": () => new ScriptedChatModel([call("ask_operator", { question: "From c?" }), new AIMessage("C")]),
  };
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: ({ model }) => scripts[model]?.() ?? new ScriptedChatModel([new AIMessage(model)]),
  });
  const app = createApp(engine);
  const { id } = (await (await post(app, "/api/runs", { workflowId: "p" })).json()) as { id: string };
  const events = async () => (await engine!.getRun(id))!.events;
  const questionOf = async (step: string) =>
    (await events()).flatMap((e) => (e.type === "question-asked" && e.step === step ? [e.questionId] : []))[0];
  await waitFor(async () => !!(await questionOf("b")) && !!(await questionOf("c")));

  // Whichever was asked first, c gets its own answer.
  const questionId = await questionOf("c");
  expect((await post(app, `/api/runs/${id}/answer`, { answer: "Yes", questionId })).status).toBe(202);
  await waitFor(async () => (await events()).some((e) => e.type === "step-output" && e.step === "c"));
  expect((await events()).filter((e) => e.type === "question-answered")).toMatchObject([{ step: "c", answer: "Yes" }]);
  // Sent again it is refused, and not given to b.
  expect((await post(app, `/api/runs/${id}/answer`, { answer: "Yes", questionId })).status).toBe(409);

  await post(app, `/api/runs/${id}/cancel`);
  const diff = await app.request(`/api/runs/${id}/paths/b/diff`);
  expect(((await diff.json()) as { diff: string }).diff).toContain("+B");
  expect((await app.request(`/api/runs/${id}/paths/c/diff`)).status).toBe(404);
});
