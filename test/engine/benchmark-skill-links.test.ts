/** A Trial's skills are read again while it runs, from files it can swap for links at any moment. */
import { mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, expect, it, vi } from "vitest";
import { benchmarkWorkspace, measureOne } from "../support/benchmark-fixture.js";
import { flow } from "../support/flow.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

/** Called around each look at where a path leads: the moment between a check and what follows, or came before, it. */
const race = vi.hoisted(() => ({}) as { before?: (path: string) => void; after?: (path: string) => void });
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const realpath = async (path: string) => {
    race.before?.(path);
    const found = await real.realpath(path);
    race.after?.(path);
    return found;
  };
  return { ...real, realpath, default: { ...real, realpath } };
});

let opened: Awaited<ReturnType<typeof benchmarkWorkspace>> | undefined;
afterEach(async () => {
  race.before = race.after = undefined;
  await opened?.engine.idle();
  await opened?.engine.close();
  opened?.ws.cleanup();
  opened = undefined;
});

const skill = (text: string) => `---\nname: how\ndescription: How.\n---\n${text}\n`;

it.each(["file", "folder"])(
  "a skill is not read through a link (to its %s) that the Trial swaps in around the check",
  async (kind) => {
    const models: Record<string, ScriptedChatModel> = {};
    let skillFolder = "";
    let secrets = "";
    const target = () => (kind === "file" ? join(skillFolder, "SKILL.md") : skillFolder);
    const linkOut = () => {
      renameSync(target(), `${skillFolder}-real`);
      symlinkSync(kind === "file" ? join(secrets, "SKILL.md") : secrets, target());
    };
    const putBack = () => {
      rmSync(target());
      renameSync(`${skillFolder}-real`, target());
    };
    const swaps = () => {
      let linked = false;
      return (path: string, link: boolean) => {
        if (!skillFolder || !path.endsWith("/how/SKILL.md") || linked === link) return;
        linked = link;
        if (link) linkOut();
        else putBack();
      };
    };
    opened = await benchmarkWorkspace({
      workflows: {
        w: flow("a b c", ["a b", "b c"], { b: "skills: { required: [how] }", c: "skills: { required: [how] }" }, [
          "a, b, c",
        ]),
      },
      files: { ".claude/skills/how/SKILL.md": skill("the real one") },
      cases: { one: { yaml: "grader: { type: command, run: 'false' }\n" } },
      options: {
        chatModelFactory: ({ model }) => {
          const say = () => {
            const trees = join(opened!.ws.dir, ".telemachus/worktrees");
            const [tree] = readdirSync(trees).filter((name) => name.startsWith("run-"));
            skillFolder = join(trees, tree!, ".claude/skills/how");
            secrets = join(opened!.ws.dir, "secrets");
            mkdirSync(secrets, { recursive: true });
            writeFileSync(join(secrets, "SKILL.md"), skill("the secret"));
            const swap = swaps();
            if (model === "m-a") {
              // Read through the link, and checked once it is gone.
              if (kind === "file") linkOut();
              race.before = (path) => {
                if (path.endsWith("/how/SKILL.md") && kind === "file") {
                  race.before = undefined;
                  putBack();
                }
              };
            } else {
              // Checked as it should be, and read through the link.
              race.before = (path) => swap(path, false);
              race.after = (path) => swap(path, true);
            }
            return new AIMessage(`${model} is done`);
          };
          return (models[model] ??= new ScriptedChatModel([say, say]));
        },
      },
    });
    await (
      await measureOne(opened.engine, { workflowId: "w", k: 1, concurrency: 1 })
    ).done;
    const sent = Object.values(models).flatMap((m) => m.calls.flatMap((c) => c.messages.map((x) => String(x.content))));
    expect(sent.some((text) => text.includes('# Start of Step "c"'))).toBe(true);
    expect(sent.join("\n")).not.toContain("the secret");
  },
);
