import { AIMessage, AIMessageChunk } from "@langchain/core/messages";
import { afterEach, describe, expect, it } from "vitest";
import { openEngine, type Engine } from "../../src/engine/index.js";
import { objectSchema, routeFor } from "../../src/engine/output-fields.js";
import { parallelPathsFrom } from "../../src/engine/parallel-paths.js";
import type { Workflow } from "../../src/engine/workflow-schema.js";
import { createFixtureWorkspace, type FixtureWorkspace } from "../support/fixture-workspace.js";
import { ScriptedChatModel } from "../support/scripted-chat-model.js";

let ws: FixtureWorkspace;
let engine: Engine | undefined;
afterEach(async () => {
  await engine?.idle();
  await engine?.close();
  engine = undefined;
  ws?.cleanup();
});

async function setup(yaml: string, models: Record<string, ScriptedChatModel> = {}, allowParallelPaths = true) {
  ws = createFixtureWorkspace({ ".telemachus/workflows/w.yaml": yaml });
  engine = await openEngine({
    workspaceDir: ws.dir,
    env: { ANTHROPIC_API_KEY: "k" },
    chatModelFactory: (spec) => models[spec.model]!,
    ...(allowParallelPaths ? { allowParallelPaths } : {}),
  });
  return engine;
}

/** A Workflow of `transitions` such as "a b" or "a c [x, y]", whose Steps are named in order. `extra` adds to a Step. */
function flow(steps: string, transitions: string[], extra: Record<string, string> = {}, bounds: string[] = []) {
  const step = (id: string) =>
    `  - { id: ${id}, instruction: Do ${id}., model: { name: m-${id} }${extra[id] ? `, ${extra[id]}` : ""} }`;
  const transition = (t: string) => {
    const [, from, to, when] = /^(\S+) (\S+)(?: (\[.*\]))?$/.exec(t)!;
    return `  - { from: ${from}, to: ${to}${when ? `, when: ${when}` : ""} }`;
  };
  return [
    "name: W",
    "steps:",
    ...steps.split(" ").map(step),
    ...(transitions.length ? ["transitions:", ...transitions.map(transition)] : []),
    ...(bounds.length ? ["contextBounds:", ...bounds.map((b, i) => `  - { id: g${i + 1}, steps: [${b}] }`)] : []),
  ].join("\n");
}
const decides = (type: string, options: string[], more = "") =>
  `output: { fields: [{ name: pick, type: ${type}, options: [${options.join(", ")}] }${more}] }, decidedBy: pick`;

const problems = async (yaml: string, allowed = true) =>
  (await (await setup(yaml, {}, allowed)).validateWorkflow("w"))!.problems;
const messages = async (yaml: string) => (await problems(yaml)).map((p) => p.message);
const read = async (yaml: string): Promise<Workflow> => (await (await setup(yaml)).workflows())[0]!.workflow!;

const submit = (args: Record<string, unknown>) => () =>
  new AIMessageChunk({ content: "", tool_calls: [{ name: "extract", args, id: "t" }] });
const says = (text: string) => new ScriptedChatModel([new AIMessage(text)]);

const DIAMOND = ["a b", "a c", "b d", "c d"];

describe("a field of several choices", () => {
  it("is asked of the model as a list of one or more of its options, none twice", () => {
    expect(
      objectSchema([{ name: "reviews", type: "choices", options: ["security", "style"], required: true }]),
    ).toEqual({
      type: "object",
      properties: {
        reviews: {
          type: "array",
          items: { type: "string", enum: ["security", "style"] },
          minItems: 1,
          uniqueItems: true,
        },
      },
      required: ["reviews"],
    });
  });

  it("is checked, and its options decide where the Run goes", async () => {
    const triage = new ScriptedChatModel([
      submit({ pick: [] }),
      submit({ pick: ["style", "style"] }),
      submit({ pick: ["style"] }),
    ]);
    const e = await setup(
      flow(
        "triage security style report",
        ["triage security [security]", "triage style [style]", "security report", "style report"],
        { triage: decides("choices", ["security", "style"]) },
      ),
      { "m-triage": triage, "m-style": says("S"), "m-report": says("R") },
    );
    const record = await (await e.startRun("w", {})).done;
    expect(record.error).toBeUndefined();
    expect(record.events.filter((ev) => ev.type === "attempt-failed")).toHaveLength(2);
    expect(Object.keys(record.outputs)).toEqual(["triage", "style", "report"]);
  });

  it("needs options, and can't be a field of a list's items", async () => {
    expect(await messages(flow("a", [], { a: "output: { fields: [{ name: x, type: choices }] }" }))).toEqual([
      'Step "a": Output field "x" is a choice with no options',
    ]);
    const inItems = "output: { fields: [{ name: l, type: list, fields: [{ name: x, type: choices }] }] }";
    expect(await (await setup(flow("a", [], { a: inItems }))).workflows()).toMatchObject([{ valid: false }]);
  });

  it("can't decide when it is optional", async () => {
    const a = decides("choices", ["x", "y"]).replace("type: choices", "type: choices, required: false");
    expect(await problems(flow("a b c d", ["a b [x]", "a c [y]", "b d", "c d"], { a }))).toMatchObject([
      { rule: "undecided-branch", step: "a" },
    ]);
  });
});

describe("the Transitions an Output takes", () => {
  const to = async (yaml: string, output: string) => {
    const wf = await read(yaml);
    return routeFor(wf, wf.steps[0]!, output);
  };
  it("are all of them without a deciding field, whatever `when` says", async () => {
    expect(await to(flow("a b c d", ["a b [x]", "a c", "b d", "c d"]), "free text")).toEqual(["b", "c"]);
  });
  it("are every one of the value given", async () => {
    const yaml = flow("a b c d e", ["a b [x]", "a c [x]", "a e [y]", "b d", "c d"], {
      a: decides("choice", ["x", "y"]),
    });
    expect(await to(yaml, '{"pick":"x"}')).toEqual(["b", "c"]);
    expect(await to(yaml, '{"pick":"y"}')).toEqual(["e"]);
  });
  it("are those of each choice picked, in the Workflow's order", async () => {
    const yaml = flow("a b c d e", ["a b [x]", "a c [y]", "a d [z]", "b e", "c e", "d e"], {
      a: decides("choices", ["x", "y", "z"]),
    });
    expect(await to(yaml, '{"pick":["z","x"]}')).toEqual(["b", "d"]);
  });
  it("are none when the deciding field is missing", async () => {
    expect(await to(flow("a b c", ["a b", "a c"], { a: "decidedBy: gone" }), "{}")).toEqual([]);
  });
});

describe("the Parallel Paths of a Step", () => {
  it("are the Steps from each Transition up to the Joining Step, choices and loops included", async () => {
    const wf = await read(
      flow("a b b2 c d e", ["a b", "a c", "b b2", "b2 b [again]", "b2 d [done]", "c d", "d a [redo]", "d e [end]"], {
        b2: decides("choice", ["again", "done"]),
        d: decides("choice", ["redo", "end"]),
      }),
    );
    expect(parallelPathsFrom(wf, "a")).toEqual({
      from: "a",
      paths: [
        { first: "b", steps: ["b", "b2"] },
        { first: "c", steps: ["c"] },
      ],
      joining: "d",
    });
    expect(parallelPathsFrom(wf, "b2")).toBeUndefined();
    expect((await engine!.validateWorkflow("w"))!.problems).toEqual([]);
  });

  it("leave out a Transition that is never taken with another", async () => {
    const wf = await read(
      flow("a b c d alone", ["a b [x]", "a c [x]", "a alone [y]", "b d", "c d"], { a: decides("choice", ["x", "y"]) }),
    );
    expect(parallelPathsFrom(wf, "a")!.paths.map((p) => p.first)).toEqual(["b", "c"]);
    expect((await engine!.validateWorkflow("w"))!.problems).toEqual([]);
  });
});

describe("Parallel Paths that could not run", () => {
  const WRITES = "files: { write: true }";

  it("must all lead to one Joining Step", async () => {
    expect(await problems(flow("a b c", ["a b", "a c"]))).toEqual([
      {
        rule: "invalid-parallel-paths",
        step: "a",
        message:
          'Step "a" starts Parallel Paths at "b" and "c" that meet at no Step: every way out of each must lead to the same Joining Step',
      },
    ]);
  });

  it("must not end the Run, or go back to the Step that started them", async () => {
    const b = decides("choice", ["on", "out"]);
    expect(await problems(flow("a b c d e", ["a b", "a c", "b d [on]", "b e [out]", "c d"], { b }))).toEqual([
      {
        rule: "invalid-parallel-paths",
        step: "e",
        message:
          'Step "e" ends the Run inside the Parallel Path from "a" to "b": every way out of it must lead to the Joining Step "d"',
      },
    ]);
    expect(await problems(flow("a b c d", ["a b", "a c", "b d [on]", "b a [out]", "c d"], { b }))).toEqual([
      {
        rule: "invalid-parallel-paths",
        transition: { from: "b", to: "a" },
        message:
          'Transition b -> a leaves the Parallel Path from "a" to "b" for the Step that started it: every way out of it must lead to the Joining Step "d"',
      },
    ]);
    expect(await problems(flow("a b c d", ["a a", "a b", "a c", "b d", "c d"]))).toMatchObject([
      { rule: "invalid-parallel-paths", transition: { from: "a", to: "a" } },
    ]);
  });

  it("must not share a Step", async () => {
    const x = decides("choice", ["m", "k"]);
    expect(
      await messages(flow("a b c m k d", ["a b", "a c", "b m", "c m [m]", "c k [k]", "m d", "k d"], { c: x })),
    ).toEqual(['Step "m" is in more than one Parallel Path of Step "a": those that start at "b" and "c"']);
  });

  it("must be entered only through their first Step, from the Step that starts them", async () => {
    const a = decides("choice", ["both", "late"]);
    expect(
      await problems(flow("a b b2 c d", ["a b [both]", "a c [both]", "a b2 [late]", "b b2", "b2 d", "c d"], { a })),
    ).toEqual([
      {
        rule: "invalid-parallel-paths",
        transition: { from: "a", to: "b2" },
        message:
          'Transition a -> b2 enters the Parallel Path from "a" to "b", which only its own Transition a -> b may do',
      },
    ]);
    const d = decides("choice", ["redo", "end"]);
    expect(await messages(flow("a b c d e", [...DIAMOND, "d b [redo]", "d e [end]"], { d }))).toEqual([
      'Transition d -> b enters the Parallel Path from "a" to "b", which only its own Transition a -> b may do',
    ]);
    // A Run would start in the middle of a path.
    expect(await messages(flow("b a c d e", [...DIAMOND, "d a [redo]", "d e [end]"], { d }))).toEqual([
      'Step "b" is where a Run starts, so it can\'t be in the Parallel Path from "a" to "b": only "a" may start that',
    ]);
  });

  it("must not have a Transition straight to the Joining Step beside them", async () => {
    const told = [
      {
        rule: "invalid-parallel-paths",
        transition: { from: "a", to: "d" },
        message:
          'Transition a -> d leads straight to the Joining Step of the Parallel Paths "a" starts: remove it, and have a path hand on what "d" needs',
      },
    ];
    expect(await problems(flow("a b c d", [...DIAMOND, "a d"]))).toEqual(told);
    expect(await problems(flow("a b d", ["a b", "a d", "b d"]))).toEqual(told);
    const a = decides("choice", ["both", "none"]);
    expect(await problems(flow("a b c d", ["a b [both]", "a c [both]", "a d [none]", "b d", "c d"], { a }))).toEqual(
      told,
    );
  });

  it("must not start paths of their own", async () => {
    expect(await messages(flow("a b c p q r d", ["a b", "a c", "b p", "b q", "p r", "q r", "r d", "c d"]))).toEqual([
      'Step "b" is in the Parallel Path from "a" to "b", so it can\'t start Parallel Paths of its own',
    ]);
  });

  it("must hold a Context Bound whole, or none of it", async () => {
    const steps = "a b b2 c d e";
    const transitions = ["a b", "a c", "b b2", "b2 d", "c d", "d e"];
    // Bound Steps share a Provider.
    expect(await messages(flow(steps, transitions, {}, ["b, b2", "d, e"]))).toEqual([]);
    expect(await problems(flow(steps, transitions, {}, ["b2, d"]))).toEqual([
      {
        rule: "invalid-context-bound",
        message:
          'Context Bound "g1" holds "b2" and "d", which are not all in one Parallel Path of Step "a": it must lie wholly in one, or wholly outside them all',
      },
    ]);
  });

  it("need a Joining Step that may write files when two or more could change files", async () => {
    const told = [
      {
        rule: "invalid-parallel-paths",
        step: "d",
        message:
          'Joining Step "d" must be able to write files: the Parallel Paths that start at "b" and "c" could each change files, and it settles their conflicts',
      },
    ];
    expect(await problems(flow("a b c d", DIAMOND, { b: WRITES, c: "shell: true" }))).toEqual(told);
    expect(await problems(flow("a b c d", DIAMOND, { b: WRITES, c: WRITES, d: "shell: true" }))).toEqual(told);
    expect(await problems(flow("a b c d", DIAMOND, { b: WRITES, c: "shell: true", d: WRITES }))).toEqual([]);
    expect(await problems(flow("a b c d", DIAMOND, { b: WRITES, c: "files: {}" }))).toEqual([]);
    const mcp = await messages(flow("a b c d", DIAMOND, { b: WRITES, c: "mcpTools: [{ server: s, tool: t }]" }));
    expect(mcp).toContain(told[0]!.message);
  });
});

it("a loop from a later Step back to the Joining Step, and two parallel parts in a row, are allowed", async () => {
  const e = decides("choice", ["redo", "end"]);
  expect(await messages(flow("a b c d e f", [...DIAMOND, "d e", "e d [redo]", "e f [end]"], { e }))).toEqual([]);
  expect(await messages(flow("a b c d x y z", [...DIAMOND, "d x", "d y", "x z", "y z"]))).toEqual([]);
});

describe("what the Transitions taken together hand on", () => {
  /** Two optional fields, `one` and `two`, each handed on by the Transition to `b` and to `c`. */
  const briefs = (a: string, whens: [string, string]) =>
    flow("a b c d", [`a b${whens[0]}`, `a c${whens[1]}`, "b d", "c d"], { a })
      .replace("to: b", "handsOn: [one], to: b")
      .replace("to: c", "handsOn: [two], to: c");
  const OPTIONAL = ", { name: one, type: text, required: false }, { name: two, type: text, required: false }";
  const errorsOf = async (yaml: string, first: Record<string, unknown>, then: Record<string, unknown>) => {
    const a = new ScriptedChatModel([submit(first), submit(then)]);
    const b = says("B");
    const e = await setup(yaml, { "m-a": a, "m-b": b, "m-c": says("C"), "m-d": says("D") });
    const record = await (await e.startRun("w", {})).done;
    const extract = (a.calls[0]!.bound as { name: string; description: string }[]).find((t) => t.name === "extract")!;
    return {
      told: extract.description,
      errors: record.events.flatMap((ev) => (ev.type === "attempt-failed" ? ev.errors : [])),
    };
  };

  it("is needed in every Output when no field decides", async () => {
    const a = `output: { fields: [${OPTIONAL.slice(2)}] }`;
    const { told, errors } = await errorsOf(briefs(a, ["", ""]), { one: "1" }, { one: "1", two: "2" });
    expect(told).toContain("Also fill in one, two.");
    expect(errors).toEqual(["two: missing, and handed on"]);
  });

  it("is needed for each choice picked, and only for those", async () => {
    const yaml = briefs(decides("choices", ["x", "y"], OPTIONAL), [" [x]", " [y]"]);
    const { told, errors } = await errorsOf(yaml, { pick: ["x", "y"], one: "1" }, { pick: ["x"], one: "1" });
    expect(told).toContain('When pick includes "x", also fill in one. When pick includes "y", also fill in two.');
    expect(errors).toEqual(['two: missing, and handed on when pick includes "y"']);
  });

  it("is needed by every Transition of the one value given", async () => {
    const yaml = briefs(decides("choice", ["x"], OPTIONAL), [" [x]", " [x]"]);
    const { told, errors } = await errorsOf(yaml, { pick: "x" }, { pick: "x", one: "1", two: "2" });
    expect(told).toContain('When pick is "x", also fill in one, two.');
    expect(errors).toEqual([
      'one: missing, and handed on when pick is "x"',
      'two: missing, and handed on when pick is "x"',
    ]);
  });
});

it("refuses to run a Workflow that starts Parallel Paths, saying how to do without", async () => {
  const refusal = (instead: string) => [
    {
      rule: "unsupported-parallel-paths",
      step: "a",
      message: `Step "a" can take several Transitions at once, and Parallel Paths are not supported yet: ${instead}`,
    },
  ];
  expect(await problems(flow("a b c d", DIAMOND), false)).toEqual(
    refusal("choose the Choice or Yes/no field that decides which one is taken"),
  );
  await expect(engine!.startRun("w", {})).rejects.toMatchObject({ code: "invalid-workflow" });
  const picked = ["a b [x]", "a c [x, y]", "b d", "c d"];
  expect(await problems(flow("a b c d", picked, { a: decides("choice", ["x", "y"]) }), false)).toEqual(
    refusal("send each value of pick to one Transition only"),
  );
  expect(await problems(flow("a b c d", picked, { a: decides("choices", ["x", "y"]) }), false)).toEqual(
    refusal("decide with a Choice or Yes/no field, which picks one"),
  );
});
