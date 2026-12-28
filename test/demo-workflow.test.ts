import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { DemoModel } from "../demo/model.js";
import { openEngine, type Engine } from "../src/engine/index.js";
import { transitionWarnings, workflowWarnings } from "../src/engine/validation.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "./support/fixture-workspace.js";

let ws: FixtureWorkspace;
let engine: Engine;
afterEach(async () => {
  await engine?.close();
  ws?.cleanup();
});

const DEMO = new URL("../demo/workspace", import.meta.url).pathname;
const MCP_SERVER = new URL("./support/demo-mcp-server.mjs", import.meta.url).pathname;

/** The demo as demo/server.ts opens it, except that its MCP servers are local: npx would need the network. */
async function openDemo() {
  const files = Object.fromEntries(
    readdirSync(DEMO, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
      .map((path) => [path.slice(DEMO.length + 1), readFileSync(path, "utf8")]),
  );
  const server = { command: process.execPath, args: [MCP_SERVER] };
  ws = createFixtureWorkspace({
    ...files,
    ".mcp.json": JSON.stringify({ mcpServers: { filesystem: server, memory: server } }),
  });
  const workflow = ".telemachus/workflows/release-notes.yaml";
  ws.write({ [workflow]: files[workflow]!.replaceAll("__WORKSPACE__", ws.dir) });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "demo" },
    chatModelFactory: () => new DemoModel({}),
  });
}

it("the demo's Workflow is valid, without warnings", async () => {
  await openDemo();
  const entry = (await engine.workflows()).find((w) => w.id === "release-notes")!;
  expect(entry.problems).toBeUndefined();
  expect(entry.valid).toBe(true);
  expect(workflowWarnings(entry.workflow!, (await engine.modelProfiles()).profiles)).toEqual([]);
  expect(transitionWarnings(entry.workflow!)).toEqual([]);
});

it("the demo's draft is sent back once, continues its own context, and once approved is published and recorded in parallel", async () => {
  await openDemo();
  const paused = await (
    await engine.startRun("release-notes", { version: "2.4.0", changes: "Add shell completions; Fix proxy support" })
  ).done;
  expect(paused.error).toBeUndefined();
  // One approval covers both Parallel Paths.
  expect(paused.pauses).toMatchObject([{ step: "review", to: ["publish", "remember"] }]);
  const run = await (await engine.approveRun(paused.id)).done;
  expect(run.error).toBeUndefined();
  expect(run.status).toBe("succeeded");

  const visits = run.events.flatMap((e) => (e.type === "step-started" ? [[e.step, e.continues]] : []));
  // Which of the two paths starts first is not settled.
  const paths = visits.splice(5, 2).map(([step]) => step);
  expect(paths.sort()).toEqual(["publish", "remember"]);
  expect(visits).toEqual([
    ["gather", undefined],
    ["draft", undefined],
    ["review", undefined],
    ["draft", "draft"],
    ["review", undefined],
    ["announce", undefined],
  ]);
  const announced = run.events.findLast((e) => e.type === "step-output");
  expect(announced).toMatchObject({
    step: "announce",
    output:
      "Acme CLI 2.4.0 is out, with 5 changes. Its notes are in RELEASE_NOTES.md, and it is in the knowledge graph.",
  });
  expect(readFileSync(join(ws.dir, run.worktree!, "ANNOUNCEMENT.md"), "utf8")).toMatch(/^Acme CLI 2\.4\.0 is out/);
  expect(readFileSync(join(ws.dir, run.worktree!, "RELEASE_NOTES.md"), "utf8")).toBe(`# Acme CLI 2.4.0
## Highlights
- Add --json flag
- Faster startup
- Add shell completions
- Fix proxy support
## Breaking changes
- Remove deprecated sync command
## Fixes
- See Highlights.
`);
});
