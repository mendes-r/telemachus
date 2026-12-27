import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

const KEY = { ANTHROPIC_API_KEY: "k" };
let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const step = (id: string, extra = "") => `
  - id: ${id}
    instruction: Do ${id}.
    model: { name: m }${extra}`;
const DECIDES = `
    output:
      fields:
        - { name: verdict, type: choice, options: [pass, revise] }
    decidedBy: verdict`;
const branch = (extra: string, transitions: string) =>
  `name: W\nsteps:${step("a", extra)}${step("b")}${step("c")}\ntransitions:\n${transitions}`;

async function validate(yaml: string, files: Record<string, string> = {}) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml, ...files });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    chatModelFactory: () => new ScriptedChatModel([]),
    env: KEY,
  });
  try {
    return await engine.validateWorkflow("w");
  } finally {
    await engine.close();
  }
}

it("reports a Step that cannot be reached from the start, naming the Step", async () => {
  const result = await validate(
    `name: W\nsteps:${step("a")}${step("b")}${step("island")}\ntransitions:\n  - { from: a, to: b }\n`,
  );
  expect(result?.valid).toBe(false);
  expect(result?.problems).toEqual([expect.objectContaining({ rule: "unreachable-step", step: "island" })]);
});

it("reports a loop with no exit, naming a Step in the loop", async () => {
  const result = await validate(
    `name: W\nsteps:${step("a")}${step("b")}\ntransitions:\n  - { from: a, to: b }\n  - { from: b, to: a }\n`,
  );
  expect(result?.problems.map((p) => p.rule)).toContain("loop-without-exit");
  expect(result?.problems.find((p) => p.rule === "loop-without-exit")?.step).toBeDefined();
});

it("accepts a branching Step whose every value leads to one Transition", async () => {
  const result = await validate(
    branch(DECIDES, "  - { from: a, to: b, when: [pass] }\n  - { from: a, to: c, when: [revise] }\n"),
  );
  expect(result?.problems).toEqual([]);
});

it("refuses a branching Step with no deciding field, which would take every Transition", async () => {
  const result = await validate(branch("", "  - { from: a, to: b }\n  - { from: a, to: c }\n"));
  expect(result?.problems).toEqual([expect.objectContaining({ rule: "unsupported-parallel-paths", step: "a" })]);
});

it("reports a value that leads nowhere and a Transition that is never taken", async () => {
  const result = await validate(branch(DECIDES, "  - { from: a, to: b, when: [pass] }\n  - { from: a, to: c }\n"));
  expect(result?.problems.map((p) => p.message)).toEqual([
    'Step "a": no Transition is taken when verdict is "revise"',
    "Transition a -> c is never taken: give it a value of verdict",
  ]);
});

it("reports a value two Transitions claim, and one the field can't be", async () => {
  const result = await validate(
    branch(DECIDES, "  - { from: a, to: b, when: [pass, revise] }\n  - { from: a, to: c, when: [pass, maybe] }\n"),
  );
  expect(result?.problems.map((p) => p.message)).toEqual([
    'Transition a -> c names "maybe", which verdict can\'t be',
    'Step "a" can take several Transitions at once, and Parallel Paths are not supported yet: send each value of verdict to one Transition only',
  ]);
});

it("reports Output fields with a bad or repeated name, and a choice with no options", async () => {
  const result = await validate(
    `name: W\nsteps:${step(
      "a",
      `
    output:
      fields:
        - { name: ok, type: choice }
        - { name: ok, type: text }
        - { name: "two words", type: text }
        - { name: tickets, type: list, fields: [{ name: "", type: text }] }`,
    )}\n`,
  );
  expect(result?.problems.map((p) => p.rule)).toEqual(Array(4).fill("invalid-field"));
});

it("reports a Step with no instruction as a problem of that Step, and still reads the Workflow", async () => {
  const result = await validate(`name: W\nsteps:\n  - id: a\n    instruction: ""\n    model: { name: m }\n`);
  expect(result?.valid).toBe(false);
  expect(result?.problems).toEqual([expect.objectContaining({ rule: "missing-instruction", step: "a" })]);
});

it("treats an instruction of only whitespace as missing", async () => {
  const result = await validate(`name: W\nsteps:\n  - id: a\n    instruction: "  "\n    model: { name: m }\n`);
  expect(result?.problems.map((p) => p.rule)).toEqual(["missing-instruction"]);
});

it("reports Transitions to unknown Steps and duplicate Step ids", async () => {
  const result = await validate(`name: W\nsteps:${step("a")}${step("a")}\ntransitions:\n  - { from: a, to: ghost }\n`);
  expect(result?.problems).toContainEqual(expect.objectContaining({ rule: "duplicate-step", step: "a" }));
  expect(result?.problems).toContainEqual(
    expect.objectContaining({ rule: "unknown-step", transition: { from: "a", to: "ghost" } }),
  );
});

it("reports malformed Run Inputs", async () => {
  const result = await validate(
    `name: W\ninputs:\n  - { name: x, type: string }\n  - { name: x, type: string }\n  - { name: "bad name", type: number }\nsteps:${step("a")}\n`,
  );
  const inputs = result?.problems.filter((p) => p.rule === "invalid-input") ?? [];
  expect(inputs.map((p) => p.input).sort()).toEqual(["bad name", "x"]);
});

it("reports skills that are not in the Inventory, naming the Step", async () => {
  const result = await validate(`name: W\nsteps:${step("a", "\n    skills: { required: [ghost] }")}\n`, {
    ".claude/skills/real/SKILL.md": "---\nname: real\ndescription: d\n---\nbody\n",
  });
  expect(result?.problems).toEqual([expect.objectContaining({ rule: "unknown-skill", step: "a" })]);
});

it("reports MCP servers and tools that are missing, or need setup", async () => {
  const mcp = JSON.stringify({
    mcpServers: {
      setup: { command: "node", args: ["${input:path}"] },
    },
  });
  const tools = (...refs: string[]) => `\n    mcpTools:\n${refs.map((r) => `      - ${r}`).join("\n")}`;
  const result = await validate(
    `name: W\nsteps:${step("a", tools("{ server: nope, tool: t }", "{ server: setup, tool: t }"))}\n`,
    { ".mcp.json": mcp },
  );
  const byRule = (rule: string) => result?.problems.filter((p) => p.rule === rule);
  expect(byRule("unknown-mcp-server")).toEqual([expect.objectContaining({ step: "a" })]);
  expect(byRule("mcp-needs-setup")).toEqual([expect.objectContaining({ step: "a" })]);
});

it("reports a missing MCP tool on an available server", async () => {
  const { fixtureServer } = await import("../support/fixture-workspace.js");
  const result = await validate(
    `name: W\nsteps:${step("a", "\n    mcpTools:\n      - { server: fx, tool: absent }")}\n`,
    { ".mcp.json": JSON.stringify({ mcpServers: { fx: fixtureServer("echo") } }) },
  );
  expect(result?.problems).toEqual([expect.objectContaining({ rule: "unknown-mcp-tool", step: "a" })]);
});

it("the Workflow list and startRun apply the same Inventory-aware rules as validateWorkflow", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/w.yaml": `name: W\nsteps:${step("a", "\n    skills: { required: [ghost] }")}\n`,
  });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel([]),
  });
  try {
    const entry = (await engine.workflows()).find((w) => w.id === "w")!;
    expect(entry.valid).toBe(false);
    expect(entry.issues).toEqual([expect.objectContaining({ rule: "unknown-skill", step: "a" })]);
    await expect(engine.startRun("w", {})).rejects.toMatchObject({
      code: "invalid-workflow",
      problems: [expect.stringContaining("ghost")],
    });
  } finally {
    await engine.close();
  }
});

it("accepts a sound Workflow", async () => {
  const result = await validate(
    `name: W\nsteps:${step("a", DECIDES)}${step("b")}${step("c")}\ntransitions:\n  - { from: a, to: b, when: [pass] }\n  - { from: a, to: c, when: [revise] }\n`,
  );
  expect(result).toEqual({ valid: true, problems: [] });
});

it("refuses to start an invalid Workflow and lists its problems", async () => {
  ws = createFixtureWorkspace({
    ".telemachus/workflows/w.yaml": `name: W\nsteps:${step("a")}${step("island")}\n`,
  });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel([]),
  });
  try {
    await expect(engine.startRun("w", {})).rejects.toMatchObject({
      code: "invalid-workflow",
      problems: [expect.stringContaining("island")],
    });
  } finally {
    await engine.close();
  }
});

it("serves validation over HTTP for the editor and Run mode", async () => {
  const { createApp } = await import("../../src/server/app.js");
  ws = createFixtureWorkspace({
    ".telemachus/workflows/w.yaml": `name: W\nsteps:${step("a")}${step("island")}\n`,
  });
  const engine = await openEngine({
    workspaceDir: ws.dir,
    chatModelFactory: () => new ScriptedChatModel([]),
    env: KEY,
  });
  try {
    const app = createApp(engine);
    const res = await app.request("/api/workflows/w/validation");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ valid: false, problems: [{ rule: "unreachable-step", step: "island" }] });
    expect((await app.request("/api/workflows/missing/validation")).status).toBe(404);
  } finally {
    await engine.close();
  }
});
