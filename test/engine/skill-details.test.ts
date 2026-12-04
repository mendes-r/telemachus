import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it } from "vitest";
import { openEngine } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const skill = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${name} body\n`;

it("a Run records its Steps' skills as they were at start, whatever happens to them later", async () => {
  ws = createFixtureWorkspace(
    {
      ".claude/skills/build/SKILL.md": skill("build", "Builds it."),
      ".claude/skills/build/scripts/compile.sh": "#!/bin/sh\n",
      ".claude/skills/lint/SKILL.md": skill("lint", "Checks style."),
      ".claude/skills/unused/SKILL.md": skill("unused", "Never declared."),
      ".telemachus/workflows/p.yaml": `
name: P
steps:
  - { id: a, instruction: A., model: { name: m }, skills: { required: [build] } }
  - { id: b, instruction: B., model: { name: m }, skills: { available: [lint, build] } }
transitions:
  - { from: a, to: b, guard: { type: operator-approval } }
`,
    },
    { executable: [".claude/skills/build/scripts/compile.sh"] },
  );
  const model = new ScriptedChatModel([new AIMessage("one"), new AIMessage("two")]);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
  });
  const atStart = {
    build: { description: "Builds it.", scripts: ["compile.sh"] },
    lint: { description: "Checks style.", scripts: [] },
  };
  const paused = await (await engine.startRun("p", {})).done;
  expect(paused.skills).toEqual(atStart);

  writeFileSync(join(ws.dir, ".claude/skills/build/SKILL.md"), skill("build", "Something else."));
  writeFileSync(join(ws.dir, ".claude/skills/build/scripts/deploy.sh"), "#!/bin/sh\n");
  chmodSync(join(ws.dir, ".claude/skills/build/scripts/deploy.sh"), 0o755);
  const done = await (await engine.approveRun(paused.id)).done;

  expect(done.status).toBe("succeeded");
  expect((await engine.getRun(done.id))?.skills).toEqual(atStart);
});
