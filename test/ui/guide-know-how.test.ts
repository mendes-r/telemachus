// @vitest-environment jsdom
/**
 * The Guide's know-how must name controls as Builder mode labels them. In `guide-know-how.md`, bold marks a control's
 * on-screen label and nothing else. Here Builder mode is rendered, its labels are read off the page, and every bold
 * name must be one of them, in the part of the screen its `##` section is about.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, Fragment, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Inventory, ModelProfileInfo, ProviderInfo } from "../../src/engine/index.js";
import { WorkflowSchema } from "../../src/engine/workflow-schema.js";
import { WorkflowEditor } from "../../src/ui/editor/WorkflowEditor.js";
import { BoundPanel, StepContext, StepsPanel } from "../../src/ui/editor/bound-panels.js";
import { NextStepSection } from "../../src/ui/editor/output-fields.js";
import { TransitionPanel } from "../../src/ui/editor/panels.js";
import { ModeToggle } from "../../src/ui/mode-toggle.js";
import { NoticeSign } from "../../src/ui/notice-sign.js";
import { SettingsButton } from "../../src/ui/settings/settings-button.js";
import { openSettings } from "../../src/ui/settings/open-settings.js";
import { SettingsView } from "../../src/ui/settings/settings-view.js";
import { WorkflowSwitcher } from "../../src/ui/workflow-switcher.js";

// What the server would send. Names in braces stand for the Designer's own, as the know-how writes them.
const inventory = vi.hoisted(() => ({
  skills: [
    {
      name: "{name}",
      description: "A skill",
      path: "p",
      content: "---\nname: {name}\ndescription: A skill\n---\nBody.\n",
    },
  ],
  mcpServers: [{ name: "{server}", status: "available", tools: [{ name: "{tool}", description: "A tool" }] }],
  conflicts: [],
  problems: [],
})) as unknown as Inventory;
const providers = vi.hoisted(() => [
  {
    id: "anthropic",
    label: "anthropic · API",
    kind: "api",
    usable: true,
    models: [{ id: "listed", name: "Listed" }],
    values: [],
  },
  {
    id: "copilot",
    label: "copilot · subscription (SDK)",
    kind: "subscription",
    usable: true,
    models: [],
    values: [{ name: "GH_HOST", secret: false }],
  },
]) as unknown as ProviderInfo[];
// A model the list lacks, so both the list and the field to type in are shown. One that is not saved yet, so the
// message about it is too, and one that is not the default, so it can be made it.
const profiles = vi.hoisted(() => [
  { name: "mine", provider: "anthropic", model: "unlisted", default: true, saved: true, usable: true, usedBy: [] },
  { name: "new", provider: "anthropic", model: "listed", default: false, saved: false, usable: true, usedBy: [] },
]) as unknown as ModelProfileInfo[];

vi.mock("../../src/ui/use-live-data.js", () => ({
  useModelProfiles: () => profiles,
  useLoadedModelProfiles: () => ({ profiles }),
  useInventory: () => inventory,
  useLoadedWorkflows: () => [],
  useBenchmarkRuns: () => [],
  useWorkflowTemplates: () =>
    ["Sequential pipeline", "Review loop", "Router"].map((name) => ({
      id: name.toLowerCase().replace(/ /g, "-"),
      name,
      description: "Use when.",
      workflow: { name, inputs: [], steps: [{ id: "one", instruction: "x", model: "" }], transitions: [] },
    })),
}));
vi.mock("../../src/ui/editor/providers.js", () => ({
  ProvidersProvider: ({ children }: { children: unknown }) => children,
  useProviders: () => ({ list: providers, refresh: () => {} }),
}));

const model = "mine";
// A Workflow that declares one of everything, so every control is on screen.
const workflow = WorkflowSchema.parse({
  name: "Sample",
  inputs: [{ name: "{name}", type: "string" }],
  steps: [
    { id: "{step}", instruction: "First.", model },
    {
      id: "second",
      instruction: "Second.",
      model,
      skills: { required: ["{name}"], available: ["other"] },
      mcpTools: [{ server: "{server}", tool: "{tool}" }],
      files: {},
      shell: true,
      output: {
        fields: [
          { name: "{field}", type: "choice", options: ["yes", "no"] },
          { name: "items", type: "list", fields: [] },
          { name: "last", type: "text" },
        ],
      },
      decidedBy: "{field}",
    },
    { id: "third", instruction: "Third.", model },
    { id: "fourth", instruction: "Fourth.", model: "new" },
  ],
  transitions: [
    { from: "{step}", to: "second" },
    { from: "second", to: "third", when: ["yes"] },
    { from: "second", to: "fourth", when: ["no"] },
  ],
  contextBounds: [{ id: "shared", steps: ["{step}", "second"] }],
});

type EditorProps = Parameters<typeof WorkflowEditor>[0];

const editor = (open: boolean) =>
  createElement(WorkflowEditor, {
    doc: {
      entries: [],
      id: open ? "sample" : null,
      draft: open ? workflow : null,
      fileChanged: open,
      loads: 0,
      status: "",
      problems: open ? [{ rule: "missing-instruction", step: "second", message: "A problem." }] : [],
      edit: () => {},
      addStep: () => {},
    } as unknown as EditorProps["doc"],
    guide: {
      messages: [],
      choice: model,
      text: "",
      pending: true,
      error: "It failed.",
      canSend: false,
    } as unknown as EditorProps["guide"],
  });

const tidy = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

/** The text a person sees on an element: without what is only decoration. */
function visibleText(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"], svg').forEach((hidden) => hidden.remove());
  return tidy(copy.textContent);
}

/** The labels of the controls and headings inside `root`, as a person reads them. */
function labelsIn(root: ParentNode): string[] {
  const all = (selector: string) => [...root.querySelectorAll(selector)];
  return [
    // An icon button, or an x, is named by its tooltip.
    ...all("button").map((b) => {
      const text = visibleText(b);
      return text === "" || text === "×" ? tidy(b.getAttribute("aria-label")) : text;
    }),
    // A label's own words, not those of the field inside it.
    ...all("label").map((l) =>
      tidy(
        [...l.childNodes]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent)
          .join(""),
      ),
    ),
    ...all('option, [role="option"], legend, h3, h4, [draggable=true], .tag, .skill-drop, .start-from-name').map((el) =>
      tidy(el.textContent),
    ),
  ].filter(Boolean);
}

/** Renders `element`, then lets `visit` click through it and say which parts of the page to read. */
async function screen(element: ReactElement, visit: (page: Page) => Promise<void>) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(element));
  const found = new Set<string>();
  await visit({
    async click(name) {
      // Most clickable controls are buttons; a skill block in the Inventory is a clickable list item instead, so
      // dragging it still starts from the item itself, not from a nested button.
      const button = [...host.querySelectorAll('button, [role="button"], [role="option"]')].find(
        (b) => (b.getAttribute("aria-label") ?? visibleText(b)) === name || visibleText(b) === name,
      );
      if (!button) throw new Error(`Builder mode has no "${name}" control to get to this part of the screen`);
      // The messages sign may have opened by itself already; clicking it then would close it.
      if (name === PROBLEMS && button.getAttribute("aria-expanded") === "true") return;
      await act(async () => (button as HTMLElement).click());
    },
    read(selector) {
      const parts = selector ? [...host.querySelectorAll(selector)] : [host];
      if (parts.length === 0) throw new Error(`Nothing on screen matches ${selector}`);
      for (const part of parts) for (const label of labelsIn(part)) found.add(label);
    },
  });
  await act(async () => root.unmount());
  host.remove();
  return found;
}
interface Page {
  click(name: string): Promise<void>;
  read(selector?: string): void;
}

/** The Notice sign, holding the one problem the sample is given. */
const PROBLEMS = "Messages";
/** Builder mode with the Notice sign beside it, as the app has it. */
const withSign = (element: ReactElement) => createElement(Fragment, null, element, createElement(NoticeSign));

/** The settings view, with the form for a new Model Profile and one for changing one. */
async function settingsView() {
  openSettings();
  return screen(createElement(SettingsView, { onRename: () => {} }), async (page) => {
    page.read();
    await page.click("New Model Profile");
    page.read();
    await page.click("Edit mine");
    page.read();
  });
}

/** Each part of Builder mode, by the labels on it. */
async function builderMode() {
  const panel = (band: string) => `[aria-label="${band} panel"]`;
  return {
    // What is there whichever band is open: the bands, the Workflow's actions, its problems and the mode switch.
    frame: new Set([
      ...(await screen(withSign(editor(true)), async (page) => {
        page.read(".dock");
        page.read(panel("Guide"));
        page.read(".dock-content > :not(.canvas)");
        await page.click("Delete Workflow");
        page.read('[role="toolbar"]');
        await page.click(PROBLEMS);
        page.read(".notice-sign");
      })),
      // The same, when the Workflow has a Benchmark that is to be kept or deleted with it.
      ...(await screen(editor(true), async (page) => {
        vi.stubGlobal("fetch", async () => Response.json([{ id: "sample", cases: ["forty-two"] }]));
        await page.click("Delete Workflow");
        await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
        page.read('[aria-label="Confirm delete"]');
        vi.unstubAllGlobals();
      })),
      ...(await screen(createElement(ModeToggle, { mode: "builder", onChange: () => {} }), async (page) =>
        page.read(),
      )),
      ...(await screen(createElement(SettingsButton), async (page) => page.read())),
    ]),
    canvas: await screen(editor(true), async (page) => page.read(".canvas")),
    empty: await screen(editor(false), async (page) => page.read(".canvas-empty")),
    // The switcher's palette, its question about unsaved edits, and its form for a new Workflow.
    workflows: await screen(
      createElement(WorkflowSwitcher, {
        workflows: [
          { id: "sample", valid: true, workflow },
          { id: "other", valid: true, workflow: { ...workflow, name: "Other" } },
        ],
        loaded: true,
        openId: "sample",
        dirty: true,
        onOpen: () => {},
        onCreate: async () => {},
      }),
      async (page) => {
        await page.click("Sample");
        page.read('[role="dialog"]');
        await page.click("Other");
        page.read('[role="dialog"]');
        await page.click("Cancel");
        await page.click("Create a new Workflow");
        page.read('[role="dialog"]');
      },
    ),
    inventory: await screen(editor(true), async (page) => {
      await page.click("Inventory");
      page.read(panel("Inventory"));
      await page.click("New skill");
      page.read(panel("Inventory"));
    }),
    skill: await screen(editor(true), async (page) => {
      await page.click("Inventory");
      await page.click("{name}");
      page.read(panel("Outline"));
    }),
    step: await screen(withSign(editor(true)), async (page) => {
      await page.click(PROBLEMS);
      await page.click("second:");
      page.read(panel("Outline"));
      // One field is open at a time, and a Choice and a List show different controls.
      await page.click("{field}Choice");
      page.read(panel("Outline"));
      await page.click("itemsList");
      page.read(panel("Outline"));
    }),
    // A branching Step with no field that could decide.
    undecided: await screen(
      createElement(NextStepSection, {
        workflow: { ...workflow, steps: workflow.steps.map((s) => ({ ...s, output: { fields: [] } })) },
        stepId: "second",
        onChange: () => {},
      }),
      async (page) => page.read(),
    ),
    transition: await screen(
      createElement(TransitionPanel, { workflow, from: "{step}", to: "second", onChange: () => {} }),
      async (page) => page.read(),
    ),
    steps: await screen(
      createElement(StepsPanel, { workflow, steps: ["{step}", "third"], onChange: () => {} }),
      async (page) => page.read(),
    ),
    bound: await screen(createElement(BoundPanel, { workflow, boundId: "shared", onChange: () => {} }), async (page) =>
      page.read(),
    ),
    // A Step in no bound, joined to one.
    joinable: await screen(
      createElement(StepContext, { workflow, stepId: "third", onChange: () => {} }),
      async (page) => page.read(),
    ),
    workflow: await screen(editor(true), async (page) => {
      await page.click("Outline");
      page.read(panel("Outline"));
    }),
    guide: await screen(editor(true), async (page) => {
      await page.click("Guide");
      page.read(panel("Guide"));
    }),
    settings: await settingsView(),
  };
}

type Part = keyof Awaited<ReturnType<typeof builderMode>>;

/** Which parts of the screen each `##` section of the know-how is about. The frame is in view from all of them. */
const SECTIONS: Record<string, Part[]> = {
  "Around the screen": [],
  "The Workflow switcher": ["workflows", "empty"],
  "The canvas": ["canvas"],
  "The Inventory band": ["inventory", "canvas"],
  "The Outline band": ["workflow"],
  "Step settings": ["step", "undecided"],
  "Model Profiles and Connections": ["settings"],
  "Skill settings": ["skill"],
  "Transition settings": ["transition", "step"],
  "Context Bounds": ["bound", "joinable", "steps", "step", "canvas"],
  "Workflow settings": ["workflow"],
  "Only in the YAML file": ["inventory", "step", "workflow"],
  "Designing a Workflow": ["canvas", "inventory", "step", "transition", "workflow"],
  "The Guide panel": ["guide"],
};

// Not `import.meta.url`: under jsdom it is no file path.
const knowHow = readFileSync(join(process.cwd(), "src/engine/shipped/guide-know-how.md"), "utf8");
const sections = knowHow.split(/^## /m).map((text, i) => ({
  // What comes before the first heading is about the frame.
  title: i === 0 ? "Around the screen" : text.slice(0, text.indexOf("\n")),
  // `**` in code is a glob, not bold.
  named: [...text.replace(/`[^`]*`/g, "").matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]),
}));

let parts: Awaited<ReturnType<typeof builderMode>>;

beforeAll(async () => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    // The canvas watches its own size.
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  Element.prototype.scrollIntoView = () => {};
  parts = await builderMode();
});

describe("the Guide's know-how", () => {
  it("has only sections this test knows the place of", () => {
    expect(sections.map((s) => s.title).filter((title) => !(title in SECTIONS))).toEqual([]);
  });

  it("names controls", () => {
    expect(sections.flatMap((s) => s.named)).not.toHaveLength(0);
  });

  it("names each control as Builder mode labels it", () => {
    const missing = sections.flatMap(({ title, named }) => {
      const onScreen = new Set([...parts.frame, ...(SECTIONS[title] ?? []).flatMap((p) => [...parts[p]])]);
      return named.filter((name) => !onScreen.has(name)).map((name) => `"${name}" in "${title}"`);
    });
    expect(missing, "Controls the know-how names that are not on screen").toEqual([]);
  });
});
