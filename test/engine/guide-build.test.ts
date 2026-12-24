import { AIMessage } from "@langchain/core/messages";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, expect, it } from "vitest";
import type { openEngine as OpenEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace } from "../support/fixture-workspace.js";
import { GUIDE_PROFILES } from "../support/guide-profiles.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

const root = fileURLToPath(new URL("../..", import.meta.url));
// Inside the repository, so the built code finds its dependencies.
const cache = join(root, "node_modules", ".cache");
mkdirSync(cache, { recursive: true });
const out = mkdtempSync(join(cache, "guide-build-"));
const ws = createFixtureWorkspace({
  ...GUIDE_PROFILES,
  ".telemachus/workflows/w.yaml": "name: W\nsteps:\n  - { id: a, instruction: A., model: anthropic }\n",
});
afterAll(() => {
  rmSync(out, { recursive: true, force: true });
  ws.cleanup();
});

it("carries the Guide's know-how and the Retrospective's instructions into a built Telemachus", async () => {
  execFileSync(join(root, "node_modules", ".bin", "tsup"), ["--out-dir", out], { cwd: root, stdio: "pipe" });
  const built: { openEngine: typeof OpenEngine } = await import(pathToFileURL(join(out, "engine", "index.js")).href);
  const submit = { id: "c", name: "submit_findings", args: { findings: [] }, type: "tool_call" as const };
  const model = new ScriptedChatModel([
    new AIMessage("Here."),
    new AIMessage("Done."),
    new AIMessage({ content: "", tool_calls: [submit] }),
  ]);
  const engine = await built.openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });

  await engine.askGuide({ model: "anthropic", messages: [{ role: "designer", text: "?" }] });
  const run = await engine.startRun("w", {});
  await run.done;
  const made = await (await engine.startRetrospective(run.id, { model: "anthropic" })).done;
  await engine.close();

  const shipped = (name: string) => readFileSync(join(root, "src", "engine", "shipped", name), "utf8");
  expect(String(model.calls[0].messages[0].content)).toContain(shipped("guide-know-how.md"));
  expect(made.state).toBe("made");
  expect(String(model.calls[2].messages[0].content)).toBe(shipped("retrospective.md"));
}, 120_000);
