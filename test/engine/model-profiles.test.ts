import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AIMessage } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine, type EngineOptions } from "../../src/engine/index.js";
import { workflowWarnings } from "../../src/engine/validation.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

const PROFILES = ".telemachus/model-profiles.yaml";
const FLOW = ".telemachus/workflows/flow.yaml";

const profiles = (fast = "small") => `default: fast
profiles:
  - { name: fast, provider: anthropic, model: ${fast} }
  - { name: Deep thinker, provider: openai, model: big }
`;

const NAMED = `name: Flow
steps:
  - { id: work, instruction: Do the work., model: fast }
`;

const INLINE = `# kept as written
name: Flow
steps:
  - { id: a, instruction: A., model: { name: small } }
  - { id: b, instruction: B., model: { provider: openai, name: big } }
  - { id: c, instruction: C., model: { provider: anthropic, name: small } }
transitions:
  - { from: a, to: b }
  - { from: b, to: c }
`;

const start = async (files: Record<string, string>, options: Partial<EngineOptions> = {}) => {
  ws = createFixtureWorkspace(files);
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k" },
    chatModelFactory: () => new ScriptedChatModel([new AIMessage("done")]),
    ...options,
  });
  return engine;
};
const read = (path: string) => readFileSync(join(ws.dir, path), "utf8");
const write = (path: string, text: string) => writeFileSync(join(ws.dir, path), text);
const commit = () => {
  execFileSync("git", ["add", "-A"], { cwd: ws.dir });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", "x"], { cwd: ws.dir });
};
const only = async (e: Engine) => (await e.workflows())[0]!;

describe("Model Profiles of a Workspace", () => {
  it("lists what the file defines, which one is the default, and the Steps that name each", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED });
    expect((await e.modelProfiles()).profiles).toEqual([
      {
        name: "fast",
        provider: "anthropic",
        model: "small",
        default: true,
        saved: true,
        usable: true,
        usedBy: [{ workflowId: "flow", workflowName: "Flow", step: "work" }],
      },
      { name: "Deep thinker", provider: "openai", model: "big", default: false, saved: true, usable: true, usedBy: [] },
    ]);
  });

  it("adds a Model Profile to the file, marking the first one the default", async () => {
    const e = await start({});
    await e.addModelProfile({ name: " Fast one ", provider: "copilot", model: "gpt-5-mini" });
    await e.addModelProfile({ name: "deep", provider: "openai", model: "big" });
    expect(read(PROFILES)).toBe(
      "default: Fast one\nprofiles:\n  - name: Fast one\n    provider: copilot\n    model: gpt-5-mini\n  - name: deep\n    provider: openai\n    model: big\n",
    );
    await e.updateModelProfile("deep", { default: true });
    expect((await e.modelProfiles()).profiles.map((p) => p.default)).toEqual([false, true]);
  });

  it("refuses a name another Model Profile has, whatever its case", async () => {
    const e = await start({ [PROFILES]: profiles() });
    await expect(e.addModelProfile({ name: "FAST", provider: "openai", model: "x" })).rejects.toMatchObject({
      code: "model-profile-exists",
    });
    await expect(e.updateModelProfile("Deep thinker", { name: "Fast" })).rejects.toMatchObject({
      code: "model-profile-exists",
    });
    expect(read(PROFILES)).toBe(profiles());
  });

  it("refuses a Model Profile without a name, a supported Provider or a model", async () => {
    const e = await start({});
    for (const bad of [
      { name: "  ", provider: "openai", model: "x" },
      { name: "a", provider: "acme", model: "x" },
      { name: "a", provider: "openai", model: " " },
    ])
      await expect(e.addModelProfile(bad)).rejects.toMatchObject({ code: "invalid-model-profile" });
    expect(existsSync(join(ws.dir, PROFILES))).toBe(false);
  });

  it("never writes over a file it can't read, and says why", async () => {
    const broken = `profiles:
  - { name: a, provider: openai, model: x }
  - { name: A, provider: openai, model: y }
`;
    const e = await start({ [PROFILES]: broken });
    expect((await e.modelProfiles()).problem).toMatch(/model-profiles\.yaml.*two Model Profiles are named "A"/);
    await expect(e.addModelProfile({ name: "b", provider: "openai", model: "x" })).rejects.toMatchObject({
      code: "model-profiles-unreadable",
    });
    expect(read(PROFILES)).toBe(broken);
  });
});

describe("a Step names a Model Profile", () => {
  it("is valid, and runs on the Provider and model it stands for, which the Run records", async () => {
    const asked: unknown[] = [];
    const e = await start(
      { [PROFILES]: profiles(), [FLOW]: NAMED },
      {
        chatModelFactory: (spec) => {
          asked.push(spec);
          return new ScriptedChatModel([new AIMessage("done")]);
        },
      },
    );
    expect(await only(e)).toMatchObject({ valid: true, workflow: { steps: [{ model: "fast" }] } });
    const record = await (await e.startRun("flow", {})).done;
    expect(record.status).toBe("succeeded");
    expect(asked).toEqual([{ provider: "anthropic", model: "small" }]);
    expect(record.models).toEqual({ work: { profile: "fast", provider: "anthropic", model: "small" } });
  });

  it("is an error when no Model Profile has that name", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED.replace("fast", "gone") });
    expect((await only(e)).issues).toEqual([
      {
        rule: "unknown-model-profile",
        step: "work",
        modelProfile: "gone",
        message: 'Step "work" names Model Profile "gone", which this Workspace does not define',
      },
    ]);
    await expect(e.startRun("flow", {})).rejects.toMatchObject({ code: "invalid-workflow" });
  });

  it("is an error when it names none", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED.replace("model: fast", 'model: ""') });
    expect((await only(e)).problems).toEqual(['Step "work" has no Model Profile: pick one']);
  });

  it("is an error that names the Model Profile and says why it can't be used", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED }, { env: {} });
    const entry = await only(e);
    expect(entry.issues).toEqual([
      expect.objectContaining({ rule: "unusable-model-profile", step: "work", modelProfile: "fast" }),
    ]);
    expect(entry.problems![0]).toMatch(/^Step "work" uses Model Profile "fast", which can't be used: Set ANT/);
    expect((await e.modelProfiles()).profiles[0]).toMatchObject({
      usable: false,
      problem: expect.stringMatching(/^Set ANTHROPIC_API_KEY in the environment or the Workspace's \.env file/),
    });
  });

  it("won't start a Run, listing each unusable Model Profile with its reason", async () => {
    const two = `name: Flow
steps:
  - { id: a, instruction: A., model: fast }
  - { id: b, instruction: B., model: Deep thinker }
  - { id: c, instruction: C., model: fast }
transitions:
  - { from: a, to: b }
  - { from: b, to: c }
`;
    const e = await start({ [PROFILES]: profiles(), [FLOW]: two }, { env: {} });
    const error = await e.startRun("flow", {}).catch((x) => x);
    expect(error.code).toBe("model-profile-unusable");
    expect(error.problems).toEqual([
      expect.stringMatching(/^Model Profile "fast": Set ANTHROPIC_API_KEY/),
      expect.stringMatching(/^Model Profile "Deep thinker": Set OPENAI_API_KEY/),
    ]);
  });

  it("can't use a model that Ollama has not pulled", async () => {
    const e = await start(
      {
        [PROFILES]: `profiles:
  - { name: far, provider: ollama, model: missing }
  - { name: here, provider: ollama, model: llama3 }
`,
      },
      { fetch: (async () => Response.json({ models: [{ name: "llama3:latest" }] })) as typeof fetch },
    );
    expect((await e.modelProfiles()).profiles.map((p) => [p.name, p.usable, p.problem])).toEqual([
      ["far", false, 'ollama does not offer the model "missing"'],
      ["here", true, undefined],
    ]);
  });
});

describe("a Workflow with Provider and model written on its Steps", () => {
  it("loads with its Steps naming one Model Profile per distinct pair, writing nothing", async () => {
    const e = await start({ [FLOW]: INLINE });
    const entry = await only(e);
    expect(entry.valid).toBe(true);
    expect(entry.workflow!.steps.map((s) => s.model)).toEqual([
      "Anthropic · small",
      "OpenAI · big",
      "Anthropic · small",
    ]);
    expect((await e.modelProfiles()).profiles).toMatchObject([
      { name: "Anthropic · small", provider: "anthropic", model: "small", saved: false, default: true },
      { name: "OpenAI · big", provider: "openai", model: "big", saved: false, default: false },
    ]);
    expect(read(FLOW)).toBe(INLINE);
    expect(existsSync(join(ws.dir, PROFILES))).toBe(false);
  });

  it("names a Model Profile the Workspace already has for that Provider and model", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: INLINE });
    expect((await only(e)).workflow!.steps.map((s) => s.model)).toEqual(["fast", "Deep thinker", "fast"]);
  });

  it("is written with names, and the Model Profiles they need, when the Designer saves it unedited", async () => {
    const e = await start({ [FLOW]: INLINE });
    await e.saveWorkflow("flow", (await only(e)).workflow);
    expect(read(FLOW)).toContain("model: Anthropic · small");
    expect(read(FLOW)).not.toContain("provider");
    expect((await e.modelProfiles()).profiles.map((p) => p.saved)).toEqual([true, true]);
  });

  it("is then left alone by a save that changes nothing", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: `# kept\n${NAMED}` });
    await e.saveWorkflow("flow", (await only(e)).workflow);
    expect(read(FLOW)).toBe(`# kept\n${NAMED}`);
  });

  it("writes names, and the Model Profiles they need, when the Designer saves a change", async () => {
    const e = await start({ [FLOW]: INLINE });
    const wf = (await only(e)).workflow!;
    wf.steps[0]!.instruction = "A, carefully.";
    expect((await e.saveWorkflow("flow", wf)).valid).toBe(true);
    expect(read(FLOW)).toContain("model: Anthropic · small");
    expect(read(FLOW)).not.toContain("provider");
    expect((await e.modelProfiles()).profiles).toMatchObject([
      { name: "Anthropic · small", saved: true, default: true },
      { name: "OpenAI · big", saved: true },
    ]);
  });

  it("accepts a Step saved with a Provider and model, and writes a name for them", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED });
    const wf = (await only(e)).workflow!;
    const saved = await e.saveWorkflow("flow", {
      ...wf,
      steps: [{ ...wf.steps[0], model: { provider: "openai", name: "new-one" } }],
    });
    expect(saved.workflow!.steps[0]!.model).toBe("OpenAI · new-one");
    expect(read(FLOW)).toContain("model: OpenAI · new-one");
    expect(read(PROFILES)).toContain("name: OpenAI · new-one");
  });

  it("keeps a Step with no model name loadable, as a Step without a Model Profile", async () => {
    const e = await start({ [FLOW]: NAMED.replace("model: fast", 'model: { provider: openai, name: "" }') });
    expect((await only(e)).problems).toEqual(['Step "work" has no Model Profile: pick one']);
  });

  it("runs without being saved, and records what it resolved to", async () => {
    const e = await start({ [FLOW]: NAMED.replace("model: fast", "model: { name: small }") });
    const record = await (await e.startRun("flow", {})).done;
    expect(record.draft).toBe(false);
    expect(record.models).toEqual({ work: { profile: "Anthropic · small", provider: "anthropic", model: "small" } });
  });
});

describe("a new Workflow", () => {
  it("has its Step name the default Model Profile", async () => {
    const e = await start({ [PROFILES]: profiles().replace("default: fast", "default: Deep thinker") });
    expect((await e.createWorkflow("New")).workflow!.steps[0]!.model).toBe("Deep thinker");
  });

  it("has a Step without one when the Workspace has no Model Profiles", async () => {
    const e = await start({});
    const created = await e.createWorkflow("New");
    expect(created.workflow!.steps[0]!.model).toBe("");
    expect(created.issues).toMatchObject([{ rule: "unknown-model-profile" }]);
  });
});

describe("renaming a Model Profile", () => {
  const OTHER = `# hand-written
name: Other
steps:
  - id: x
    instruction: X.
    model: Fast # the cheap one
  - { id: "y", instruction: Y., model: Deep thinker }
transitions:
  - { from: x, to: "y" }
`;

  it("rewrites every Step that names it, in every Workflow, keeping the rest of the files", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED, ".telemachus/workflows/other.yaml": OTHER });
    await e.updateModelProfile("fast", { name: "quick" });
    expect(read(FLOW)).toContain("model: quick");
    expect(read(".telemachus/workflows/other.yaml")).toBe(OTHER.replace("model: Fast", "model: quick"));
    expect((await e.modelProfiles()).profiles[0]).toMatchObject({ name: "quick", default: true });
    expect((await e.workflows()).every((w) => w.valid)).toBe(true);
  });

  it("writes nothing for one made from inline models until the Designer saves", async () => {
    const e = await start({ [FLOW]: INLINE });
    await e.updateModelProfile("Anthropic · small", { name: "fast" });
    expect(read(FLOW)).toBe(INLINE);
    expect(existsSync(join(ws.dir, PROFILES))).toBe(false);
    expect((await only(e)).workflow!.steps.map((s) => s.model)).toEqual(["fast", "OpenAI · big", "fast"]);
    expect((await e.modelProfiles()).profiles).toMatchObject([
      { name: "fast", provider: "anthropic", model: "small", saved: false },
      { name: "OpenAI · big", saved: false },
    ]);

    expect((await e.saveWorkflow("flow", (await only(e)).workflow)).valid).toBe(true);
    expect(read(FLOW)).toContain("model: fast");
    expect((await e.modelProfiles()).profiles).toMatchObject([
      { name: "fast", saved: true },
      { name: "OpenAI · big", saved: true },
    ]);
  });

  it("says which generated name a Model Profile added for the same Provider and model replaced", async () => {
    const e = await start({ [FLOW]: INLINE });
    const added = await e.addModelProfile({ name: "quick", provider: "anthropic", model: "small" });
    expect(added.replaced).toEqual([["Anthropic · small", "quick"]]);
    expect((await e.modelProfiles()).replaced).toBeUndefined();
  });

  it("keeps the new name through a second rename before saving", async () => {
    const e = await start({ [FLOW]: INLINE });
    await e.updateModelProfile("Anthropic · small", { name: "fast" });
    await e.updateModelProfile("fast", { name: "quick" });
    expect((await only(e)).workflow!.steps.map((s) => s.model)).toEqual(["quick", "OpenAI · big", "quick"]);
    expect(existsSync(join(ws.dir, PROFILES))).toBe(false);
  });

  it("points one made from inline models elsewhere on save, in every Workflow that has those models", async () => {
    const other = ".telemachus/workflows/other.yaml";
    const e = await start({ [FLOW]: INLINE, [other]: INLINE });
    await e.updateModelProfile("Anthropic · small", { name: "fast", model: "newer" });
    expect(read(other)).toBe(INLINE);
    expect(existsSync(join(ws.dir, PROFILES))).toBe(false);
    // The files are committed, but a Run would not use what they say.
    const record = await (await e.startRun("flow", {})).done;
    expect(record).toMatchObject({ draft: true, draftReason: "model-profile", draftModelProfile: "fast" });
    expect(record.models!.a).toEqual({ profile: "fast", provider: "anthropic", model: "newer" });

    const flow = (await e.workflows()).find((w) => w.id === "flow")!;
    await e.saveWorkflow("flow", flow.workflow);
    expect(read(PROFILES)).toContain("model: newer");
    expect((await e.workflows()).map((w) => w.workflow!.steps.map((s) => s.model))).toEqual([
      ["fast", "OpenAI · big", "fast"],
      ["fast", "OpenAI · big", "fast"],
    ]);
  });

  it("changes what every Workflow naming it runs on when it is pointed elsewhere", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED.replace("model: fast", "model: { name: small }") });
    await e.updateModelProfile("fast", { model: "newer" });
    expect(read(FLOW)).toContain("model: fast");
    expect((await e.modelProfiles()).profiles.map((p) => p.name)).toEqual(["fast", "Deep thinker"]);
  });

  it("is refused for a Model Profile that does not exist", async () => {
    const e = await start({});
    await expect(e.updateModelProfile("nope", { name: "x" })).rejects.toMatchObject({ code: "unknown-model-profile" });
  });
});

describe("deleting a Model Profile", () => {
  it("is refused while any Step names it, listing those Steps", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED });
    const error = await e.deleteModelProfile("Fast").catch((x) => x);
    expect(error.code).toBe("model-profile-in-use");
    expect(error.problems).toEqual(['Workflow "Flow", Step "work"']);
    expect(read(PROFILES)).toBe(profiles());
  });

  it("removes one no Step names, and moves the default on", async () => {
    const e = await start({ [PROFILES]: profiles().replace("default: fast", "default: Deep thinker"), [FLOW]: NAMED });
    await e.deleteModelProfile("Deep thinker");
    expect((await e.modelProfiles()).profiles).toMatchObject([{ name: "fast", default: true }]);
  });
});

describe("a Run is a Draft when a Model Profile it uses has an uncommitted change", () => {
  const run = async (e: Engine) => (await e.startRun("flow", {})).done;

  it("is not a Draft when the Model Profiles are committed", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED });
    expect(await run(e)).toMatchObject({ draft: false });
  });

  it("is a Draft when the Model Profile it uses points elsewhere than committed", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED });
    write(PROFILES, profiles("other"));
    const record = await run(e);
    expect(record).toMatchObject({ draft: true, draftReason: "model-profile", draftModelProfile: "fast" });
    expect(record.workflowVersion).toBeUndefined();
  });

  it("is a Draft when the Model Profile it uses was never committed", async () => {
    const e = await start({ [FLOW]: NAMED });
    write(PROFILES, profiles());
    expect(await run(e)).toMatchObject({ draft: true, draftReason: "model-profile" });
  });

  it("is not a Draft when committed in a Workspace that is a folder of the repository", async () => {
    ws = createFixtureWorkspace({ [`sub/${PROFILES}`]: profiles(), [`sub/${FLOW}`]: NAMED });
    engine = await openEngine({
      workspaceDir: join(ws.dir, "sub"),
      env: { ANTHROPIC_API_KEY: "k" },
      chatModelFactory: () => new ScriptedChatModel([new AIMessage("done")]),
    });
    const record = await run(engine);
    expect(record).toMatchObject({ draft: false });
    // The Workflow the Run used is read back from that commit too.
    expect((await engine.runWorkflow(record.id))!.workflow).toMatchObject({ name: "Flow" });
  });

  it("is not a Draft when only a Model Profile it does not use, or the default, changed", async () => {
    const e = await start({ [PROFILES]: profiles(), [FLOW]: NAMED });
    write(
      PROFILES,
      profiles().replace("model: big", "model: bigger").replace("default: fast", "default: Deep thinker"),
    );
    expect(await run(e)).toMatchObject({ draft: false });
    commit();
    expect(await run(e)).toMatchObject({ draft: false });
  });
});

describe("a Run resumed after a pause", () => {
  it("keeps the Provider and model its Steps resolved to when it started", async () => {
    const asked: string[] = [];
    const flow = `name: Flow
steps:
  - { id: a, instruction: A., model: fast }
  - { id: b, instruction: B., model: fast }
transitions:
  - { from: a, to: b, guard: { type: operator-approval } }
`;
    const e = await start(
      { [PROFILES]: profiles(), [FLOW]: flow },
      {
        chatModelFactory: (spec) => {
          asked.push(spec.model);
          return new ScriptedChatModel([new AIMessage("done")]);
        },
      },
    );
    const paused = await (await e.startRun("flow", {})).done;
    await e.updateModelProfile("fast", { model: "repointed" });
    const record = await (await e.approveRun(paused.id)).done;
    expect(record.status).toBe("succeeded");
    expect(asked).toEqual(["small", "small"]);
    expect(record.models!.b).toEqual({ profile: "fast", provider: "anthropic", model: "small" });
  });
});

describe("the Guide", () => {
  it("answers through the Model Profile it is asked for by name", async () => {
    const asked: unknown[] = [];
    const e = await start(
      { [PROFILES]: profiles() },
      {
        chatModelFactory: (spec) => {
          asked.push(spec);
          return new ScriptedChatModel([new AIMessage("Open Details.")]);
        },
      },
    );
    const messages = [{ role: "designer" as const, text: "Help." }];
    expect(await e.askGuide({ model: "Deep Thinker", messages })).toEqual({ reply: "Open Details." });
    expect(asked).toEqual([{ provider: "openai", model: "big" }]);
    await expect(e.askGuide({ model: "gone", messages })).rejects.toMatchObject({ code: "unknown-model-profile" });
  });
});

describe("a Context Bound", () => {
  const bound = (first: string, second: string) => `name: Flow
steps:
  - { id: a, instruction: A., model: ${first} }
  - { id: b, instruction: B., model: ${second} }
transitions:
  - { from: a, to: b }
contextBounds:
  - { id: shared, steps: [a, b] }
`;
  const twoNames = `profiles:
  - { name: one, provider: anthropic, model: small }
  - { name: two, provider: anthropic, model: small }
  - { name: other, provider: openai, model: small }
`;

  it("is fine with two names for the same model, and warns of no model change", async () => {
    const e = await start({ [PROFILES]: twoNames, [FLOW]: bound("one", "two") });
    const entry = await only(e);
    expect(entry.valid).toBe(true);
    expect(workflowWarnings(entry.workflow!, (await e.modelProfiles()).profiles)).toEqual([]);
  });

  it("refuses Model Profiles of different Providers", async () => {
    const e = await start({ [PROFILES]: twoNames, [FLOW]: bound("one", "other") });
    expect((await only(e)).problems).toEqual([
      'Context Bound "shared" mixes Providers (anthropic, openai): every Step in a bound must use the same Provider',
    ]);
  });
});

describe("a Workflow file that can't be parsed", () => {
  const CONFLICTED = `name: Other
<<<<<<< HEAD
steps:
  - { id: x, instruction: X., model: fast }
=======
steps: []
>>>>>>> theirs
`;
  const files = { [PROFILES]: profiles(), [FLOW]: NAMED, ".telemachus/workflows/other.yaml": CONFLICTED };
  const refused = {
    code: "workflow-unreadable",
    message: expect.stringContaining(".telemachus/workflows/other.yaml"),
  };

  it("keeps any Model Profile from being deleted, since it may use it", async () => {
    const e = await start(files);
    await expect(e.deleteModelProfile("Deep thinker")).rejects.toMatchObject(refused);
    expect(read(PROFILES)).toBe(profiles());
  });

  it("keeps a Model Profile from being renamed or pointed elsewhere, writing nothing", async () => {
    const e = await start(files);
    await expect(e.updateModelProfile("fast", { name: "quick" })).rejects.toMatchObject(refused);
    await expect(e.updateModelProfile("fast", { model: "newer" })).rejects.toMatchObject(refused);
    expect(read(PROFILES)).toBe(profiles());
    expect(read(FLOW)).toBe(NAMED);
  });

  it("does not keep another one from being made the default", async () => {
    const e = await start(files);
    await e.updateModelProfile("Deep thinker", { default: true });
    expect(read(PROFILES)).toContain("default: Deep thinker");
  });
});
