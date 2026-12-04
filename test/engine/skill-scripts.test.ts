import { AIMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { readdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { isExecutableFile, openEngine, scriptCommand } from "../../src/engine/index.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
afterEach(() => ws?.cleanup());

const skill = (name: string) => `---\nname: ${name}\ndescription: Does ${name}\n---\n${name.toUpperCase()}-BODY\n`;
const sh = (body: string) => `#!/bin/sh\n${body}\n`;
const SCRIPTS = ".claude/skills/build/scripts";

const call = (name: string, args: Record<string, unknown>, id = "c1") =>
  new AIMessage({ content: "", tool_calls: [{ id, name, args, type: "tool_call" }] });
const run = (script: string, args: string[] = [], skillName = "build", id = "c1") =>
  call("run_script", { skill: skillName, script, args }, id);

interface Setup {
  step?: string;
  files?: Record<string, string>;
  executable?: string[];
  findShell?: () => string | undefined;
  /** Changes the Workspace before the engine opens it. */
  prepare?: (dir: string) => void;
}

async function setup(
  script: ConstructorParameters<typeof ScriptedChatModel>[0],
  {
    step = "    skills: { required: [build] }",
    files = { [`${SCRIPTS}/hello.sh`]: sh("echo hello") },
    executable = Object.keys(files),
    findShell,
    prepare,
  }: Setup = {},
) {
  ws = createFixtureWorkspace(
    {
      ".claude/skills/build/SKILL.md": skill("build"),
      ...files,
      ".telemachus/workflows/work.yaml": `
name: Work
steps:
  - id: work
    instruction: Do the work.
    model: { name: m }
${step}
`,
    },
    { executable },
  );
  prepare?.(ws.dir);
  const model = new ScriptedChatModel(script);
  const engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: () => model,
    ...(findShell ? { findShell } : {}),
  });
  const toolResults = (): string[] =>
    model.calls
      .at(-1)!
      .messages.filter((m: BaseMessage): m is ToolMessage => m instanceof ToolMessage)
      .map((m) => String(m.content));
  const start = async () => (await engine.startRun("work", {})).done;
  return { model, engine, toolResults, start };
}

it("runs a Required Skill's script on the first Turn, without the shell grant", async () => {
  const { model, toolResults, start } = await setup([run("hello.sh"), new AIMessage("done")]);
  const record = await start();

  expect(record.status).toBe("succeeded");
  expect(model.calls[0]!.tools).toEqual(["run_script"]);
  expect(String(model.calls[0]!.messages[0]!.content)).toMatch(/BUILD-BODY[\s\S]*hello\.sh/);
  expect(toolResults()).toEqual(["hello\nExit code: 0"]);
  expect(record.events).toContainEqual({
    type: "tool-call",
    step: "work",
    tool: "run_script",
    args: { skill: "build", script: "hello.sh", args: [] },
    result: "hello\nExit code: 0",
    exit: "Exit code: 0",
  });
});

const withHello = (extra: Record<string, string>) => ({ [`${SCRIPTS}/hello.sh`]: sh("echo hello"), ...extra });

it("treats only executable files directly in `scripts` that stay inside the skill as Skill Scripts", async () => {
  const { engine } = await setup([new AIMessage("done")], {
    files: withHello({
      [`${SCRIPTS}/notes.txt`]: "not executable",
      [`${SCRIPTS}/lib/helper.sh`]: sh("echo helper"),
      "outside.sh": sh("echo outside"),
    }),
    executable: [`${SCRIPTS}/hello.sh`, `${SCRIPTS}/lib/helper.sh`, "outside.sh"],
  });
  symlinkSync(join(ws.dir, "outside.sh"), join(ws.dir, SCRIPTS, "escape.sh"));
  symlinkSync("hello.sh", join(ws.dir, SCRIPTS, "alias.sh"));

  const [build] = (await engine.inventory()).skills;
  expect(build!.scripts).toEqual([
    { name: "alias.sh", path: `${SCRIPTS}/alias.sh` },
    { name: "hello.sh", path: `${SCRIPTS}/hello.sh` },
  ]);
});

it("offers no run_script when no declared skill has a Skill Script", async () => {
  const { model, start } = await setup([run("hello.sh"), new AIMessage("done")], { step: "" });
  const record = await start();
  expect(model.calls[0]!.tools).toEqual([]);
  expect(record.events).toContainEqual(expect.objectContaining({ tool: "run_script", refused: true }));
});

it("refuses undeclared skills, unknown scripts and path-like names, saying what may be called", async () => {
  const attempts: [string, string][] = [
    ["other", "other.sh"],
    ["build", "missing.sh"],
    ["build", "../scripts/hello.sh"],
    ["build", "./hello.sh"],
    ["build", "/bin/ls"],
    ["build", "lib/helper.sh"],
    ["../build", "hello.sh"],
  ];
  const other = ".claude/skills/other/scripts/other.sh";
  const { toolResults, start } = await setup(
    [...attempts.map(([s, script], i) => run(script, [], s, `c${i}`)), new AIMessage("done")],
    {
      files: withHello({
        [`${SCRIPTS}/lib/helper.sh`]: sh("echo helper"),
        ".claude/skills/other/SKILL.md": skill("other"),
        [other]: sh("echo other"),
      }),
      executable: [`${SCRIPTS}/hello.sh`, `${SCRIPTS}/lib/helper.sh`, other],
    },
  );
  const record = await start();

  expect(record.status).toBe("succeeded");
  expect(toolResults()).toHaveLength(attempts.length);
  for (const result of toolResults()) expect(result).toMatch(/^Refused:.*build: hello\.sh\.$/);
  const calls = record.events.filter((e) => e.type === "tool-call");
  expect(calls.map((e) => e.refused)).toEqual(attempts.map(() => true));
});

it("runs the Workspace's copy, in the worktree, and the script's changes appear in the Run's diff", async () => {
  const { engine, toolResults, start } = await setup(
    [
      call("write_file", { path: `${SCRIPTS}/make.sh`, content: sh("echo tampered") }, "w"),
      run("make.sh"),
      new AIMessage("done"),
    ],
    {
      step: '    skills: { required: [build] }\n    files: { write: true, paths: ["**"] }',
      files: { [`${SCRIPTS}/make.sh`]: sh("pwd; echo made > made.txt") },
    },
  );
  const record = await start();

  const worktree = realpathSync(join(ws.dir, record.worktree!));
  expect(readFileSync(join(worktree, SCRIPTS, "make.sh"), "utf8")).toContain("tampered");
  expect(toolResults().at(-1)).toBe(`${worktree}\nExit code: 0`);
  expect(await engine.runDiff(record.id)).toContain("+made");
});

it("passes arguments through unchanged and gives the script no standard input", async () => {
  const args = ["two words", "$HOME", "a;b && c | d", `"quoted" 'single'`, "*", "", "line\nbreak"];
  const { toolResults, start } = await setup([run("args.sh", args), new AIMessage("done")], {
    files: { [`${SCRIPTS}/args.sh`]: sh(`for a in "$@"; do printf '[%s]' "$a"; done; printf 'stdin=%s' "$(cat)"`) },
  });
  await start();
  expect(toolResults()).toEqual([`${args.map((a) => `[${a}]`).join("")}stdin=\nExit code: 0`]);
});

it("returns output and exit code of a failing script, run with the engine's environment", async () => {
  vi.stubEnv("TELEMACHUS_TEST_VAR", "from-env");
  const { toolResults, start } = await setup([run("fail.sh"), new AIMessage("done")], {
    files: { [`${SCRIPTS}/fail.sh`]: sh('echo "$TELEMACHUS_TEST_VAR"; echo err >&2; exit 3') },
  });
  const record = await start();
  vi.unstubAllEnvs();
  expect(record.status).toBe("succeeded");
  expect(toolResults()[0]).toContain("from-env");
  expect(toolResults()[0]).toContain("err");
  expect(toolResults()[0]).toMatch(/Exit code: 3$/);
});

it("truncates very large output", async () => {
  const { toolResults, start } = await setup([run("loud.sh"), new AIMessage("done")], {
    files: { [`${SCRIPTS}/loud.sh`]: sh("head -c 100000 /dev/zero | tr '\\0' x") },
  });
  await start();
  expect(toolResults()[0]).toBe(`${"x".repeat(30_000)}\n[output truncated]\nExit code: 0`);
});

it("stops a hanging script at the time limit, even when what it started keeps running", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const { toolResults, start } = await setup([run("hang.sh"), new AIMessage("done")], {
      files: { [`${SCRIPTS}/hang.sh`]: sh("sleep 20 &\necho started > started.txt\nwait") },
    });
    const done = start();
    const state = join(ws.dir, ".telemachus");
    const started = () => {
      try {
        return readdirSync(state, { recursive: true }).some((f) => String(f).endsWith("started.txt"));
      } catch {
        return false;
      }
    };
    while (!started()) await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(120_000);
    vi.useRealTimers();
    await done;
    expect(toolResults()[0]).toMatch(/Killed by SIGKILL \(timeout 120s\)/);
  } finally {
    vi.useRealTimers();
  }
});

it("reports a missing POSIX shell before the Run starts", async () => {
  const { engine } = await setup([new AIMessage("done")], { findShell: () => undefined });
  await expect(engine.startRun("work", {})).rejects.toMatchObject({
    code: "missing-shell",
    message: expect.stringMatching(/Skill Scripts[\s\S]*POSIX shell/),
  });
  expect(await engine.listRuns()).toEqual([]);
});

it("reports a missing POSIX shell before a paused Run resumes", async () => {
  let shell: string | undefined = "/bin/sh";
  const { engine, start } = await setup([new AIMessage("done")], {
    findShell: () => shell,
    step: `    skills: { required: [build] }
  - id: after
    instruction: Finish.
    model: { name: m }
transitions:
  - { from: work, to: after, guard: { type: operator-approval } }`,
  });
  const record = await start();
  expect(record.status).toBe("paused");
  shell = undefined;
  await expect(engine.approveRun(record.id)).rejects.toMatchObject({ code: "missing-shell" });
});

it("on Windows launches through the POSIX shell with arguments as positional parameters", () => {
  const command = scriptCommand("C:\\ws\\run.sh", ["a b", "*"], "bash.exe", "win32");
  expect(command.file).toBe("bash.exe");
  expect(command.args).toEqual(["-c", 'exec "$0" "$@"', "C:/ws/run.sh", "a b", "*"]);
  expect(command.env).toMatchObject({ MSYS: "noglob", MSYS_NO_PATHCONV: "1" });
});

it("on Windows counts a file with a shebang as executable", async () => {
  ws = createFixtureWorkspace({ with: "#!/bin/sh\n", without: "echo hi\n" });
  expect(await isExecutableFile(join(ws.dir, "with"), "win32")).toBe(true);
  expect(await isExecutableFile(join(ws.dir, "without"), "win32")).toBe(false);
});

const AVAILABLE = "    skills: { available: [build] }";
const load = (name = "build", id = "l1") => call("load_skill", { name }, id);

it("offers and runs a Required and an Available Skill's scripts in a resumed Run", async () => {
  const after = (skills: string) => `    skills: { required: [build] }
  - id: after
    instruction: Finish.
    model: { name: m }
    skills: ${skills}
transitions:
  - { from: work, to: after, guard: { type: operator-approval } }`;
  for (const [skills, beforeCall] of [
    ["{ required: [build] }", []],
    ["{ available: [build] }", [load()]],
  ] as const) {
    ws?.cleanup();
    const { model, engine, toolResults, start } = await setup(
      [new AIMessage("worked"), ...beforeCall, run("hello.sh", [], "build", "c2"), new AIMessage("done")],
      { step: after(skills) },
    );
    const paused = await start();
    expect(paused.status).toBe("paused");

    const record = await (await engine.approveRun(paused.id)).done;
    expect(record.status).toBe("succeeded");
    expect(model.calls[1]!.tools).toContain("run_script");
    expect(toolResults().at(-1)).toBe("hello\nExit code: 0");
  }
});

it("reports a missing POSIX shell before a Run whose only scripted skill is Available", async () => {
  const { engine } = await setup([new AIMessage("done")], { step: AVAILABLE, findShell: () => undefined });
  await expect(engine.startRun("work", {})).rejects.toMatchObject({ code: "missing-shell" });
  expect(await engine.listRuns()).toEqual([]);
});

it("runs an Available Skill's script only once the model has loaded the skill", async () => {
  const { model, toolResults, start } = await setup(
    [run("hello.sh", [], "build", "c1"), load(), run("hello.sh", [], "build", "c2"), new AIMessage("done")],
    { step: AVAILABLE },
  );
  const record = await start();

  expect(record.status).toBe("succeeded");
  expect(model.calls[0]!.tools).toEqual(["load_skill", "run_script"]);
  expect(String(model.calls[0]!.messages[0]!.content)).not.toContain("hello.sh");
  const [before, loaded, after] = toolResults();
  expect(before).toMatch(/^Refused:.*load_skill.*"build"/);
  expect(before).not.toContain("none");
  expect(loaded).toMatch(/BUILD-BODY[\s\S]*hello\.sh/);
  expect(after).toBe("hello\nExit code: 0");
  const calls = record.events.filter((e) => e.type === "tool-call");
  expect(calls.map((e) => e.refused ?? false)).toEqual([true, false]);
});

it("refuses a script asked for in the reply that loads its skill, and says to call it in the next one", async () => {
  const sameReply = new AIMessage({
    content: "",
    tool_calls: [
      { id: "l1", name: "load_skill", args: { name: "build" }, type: "tool_call" },
      { id: "c1", name: "run_script", args: { skill: "build", script: "hello.sh" }, type: "tool_call" },
    ],
  });
  const { toolResults, start } = await setup([sameReply, run("hello.sh", [], "build", "c2"), new AIMessage("done")], {
    step: AVAILABLE,
  });
  const record = await start();

  const [, early, later] = toolResults();
  expect(early).toMatch(/^Refused:.*"build".*next reply/);
  expect(early).not.toContain("load_skill");
  expect(later).toBe("hello\nExit code: 0");
  const calls = record.events.filter((e) => e.type === "tool-call");
  expect(calls.map((e) => e.refused ?? false)).toEqual([true, false]);
});

it("refuses a script whose link was retargeted outside the skill's folder after discovery", async () => {
  const { toolResults, start } = await setup(
    [
      // The model is first called after the Run has read the skills.
      () => {
        const link = join(ws.dir, SCRIPTS, "alias.sh");
        unlinkSync(link);
        symlinkSync(join(ws.dir, "outside.sh"), link);
        return run("alias.sh");
      },
      new AIMessage("done"),
    ],
    {
      files: withHello({ "outside.sh": sh("echo outside") }),
      executable: [`${SCRIPTS}/hello.sh`, "outside.sh"],
      prepare: (dir) => symlinkSync("hello.sh", join(dir, SCRIPTS, "alias.sh")),
    },
  );
  const record = await start();

  expect(toolResults()[0]).toMatch(/^Refused:.*alias\.sh.*outside the skill's folder/);
  expect(record.events).toContainEqual(expect.objectContaining({ tool: "run_script", refused: true }));
});
