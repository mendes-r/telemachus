import { describe, expect, it } from "vitest";
import { parseWorkflow, type WorkflowEntry } from "../../src/engine/workflows.js";
import type { Workflow } from "../../src/engine/workflow-schema.js";
import {
  closedDocument,
  documentStatus,
  problemCheck,
  reduceDocument,
  runBlocker,
  type DocumentEvent,
  type DocumentState,
} from "../../src/ui/editor/workflow-document.js";

const yaml = (instruction: string) =>
  `name: W\nsteps:\n  - { id: a, instruction: ${JSON.stringify(instruction)}, model: { name: m } }\n`;
const valid = (instruction = "Do A.", id = "w") => parseWorkflow(id, yaml(instruction));
/** A file that fails the schema (a Step's model has no name), so it holds no Workflow. */
const broken = (id = "w") => parseWorkflow(id, yaml("Do A.").replace("{ name: m }", "3"));

describe("whether the open Workflow's problems are known", () => {
  const inventory = {};
  const answered = { key: "w:1", inventory, problems: [], failed: false };

  it("is yes once the check of the file as it is has answered", () => {
    expect(problemCheck(answered, "w:1", inventory)).toBe("done");
  });

  it("is not yet before an answer, after a Save, and after the Inventory changes", () => {
    expect(problemCheck({ ...answered, key: "" }, "w:1", inventory)).toBe("pending");
    expect(problemCheck(answered, "w:2", inventory)).toBe("pending");
    expect(problemCheck(answered, "w:1", {})).toBe("pending");
  });

  it("is that the check failed, when it did", () => {
    expect(problemCheck({ ...answered, failed: true }, "w:1", inventory)).toBe("failed");
  });
});

const run = (events: DocumentEvent[], from: DocumentState = closedDocument) => events.reduce(reduceDocument, from);
const draftOf = (entry: WorkflowEntry) => entry.workflow!;
const withInstruction = (wf: Workflow, instruction: string): Workflow => ({
  ...wf,
  steps: wf.steps.map((s) => ({ ...s, instruction })),
});

describe("opening", () => {
  it("loads the Workflow as a clean draft", () => {
    const entry = valid();
    const state = run([{ type: "opened", entry }]);
    expect(state).toMatchObject({ id: "w", draft: entry.workflow, dirty: false, fileChanged: false });
    expect(documentStatus(state)).toBe("");
  });

  it("holds no draft for a file that fails the schema, and remembers why", () => {
    const entry = broken();
    expect(entry.workflow).toBeUndefined();
    const state = run([{ type: "opened", entry }]);
    expect(state).toMatchObject({ id: "w", draft: null, dirty: false });
    expect(state.baseline).toContain("model");
  });
});

describe("editing and saving", () => {
  it("is dirty after an edit and clean again after a save", () => {
    const entry = valid();
    const edited = withInstruction(draftOf(entry), "Do A better.");
    const dirty = run([
      { type: "opened", entry },
      { type: "edited", draft: edited },
    ]);
    expect(dirty).toMatchObject({ draft: edited, dirty: true });
    expect(documentStatus(dirty)).toBe("Unsaved changes");

    const saved = run([{ type: "saved", entry: valid("Do A better."), draft: edited }], dirty);
    expect(saved).toMatchObject({ draft: edited, dirty: false });
    expect(documentStatus(saved)).toBe("Saved.");
  });

  it("keeps the draft on the canvas when the saved file fails the schema", () => {
    const entry = valid();
    const emptied = withInstruction(draftOf(entry), "");
    const saved = run([
      { type: "opened", entry },
      { type: "edited", draft: emptied },
      { type: "saved", entry: broken(), draft: emptied },
    ]);
    expect(saved.draft).toBe(emptied);
    expect(saved.dirty).toBe(false);
    expect(documentStatus(saved)).toBe("Saved.");
  });

  it("does not take its own save for a hand edit, even when the saved file fails the schema", () => {
    const entry = valid();
    const emptied = withInstruction(draftOf(entry), "");
    const saved = run([
      { type: "opened", entry },
      { type: "edited", draft: emptied },
      { type: "saved", entry: broken(), draft: emptied },
    ]);
    // The watcher then reports the file the editor has just written.
    const echoed = reduceDocument(saved, { type: "listed", entries: [broken()] });
    expect(echoed).toBe(saved);
    expect(echoed.draft).toBe(emptied);
  });

  it("does not take a saved valid file for a hand edit either", () => {
    const entry = valid();
    const edited = withInstruction(draftOf(entry), "Do A better.");
    const saved = run([
      { type: "opened", entry },
      { type: "edited", draft: edited },
      { type: "saved", entry: valid("Do A better."), draft: edited },
    ]);
    expect(reduceDocument(saved, { type: "listed", entries: [valid("Do A better.")] })).toBe(saved);
  });

  it("stays dirty when the draft was edited again while the save was in flight", () => {
    const entry = valid();
    const sent = withInstruction(draftOf(entry), "One.");
    const later = withInstruction(draftOf(entry), "Two.");
    const state = run([
      { type: "opened", entry },
      { type: "edited", draft: sent },
      { type: "edited", draft: later },
      { type: "saved", entry: valid("One."), draft: sent },
    ]);
    expect(state).toMatchObject({ draft: later, dirty: true });
  });

  it("shows a refusal until the next edit", () => {
    const entry = valid();
    const refused = run([
      { type: "opened", entry },
      { type: "refused", message: "No such Workflow" },
    ]);
    expect(documentStatus(refused)).toBe("No such Workflow");
    const edited = reduceDocument(refused, { type: "edited", draft: withInstruction(draftOf(entry), "x") });
    expect(documentStatus(edited)).toBe("Unsaved changes");
  });

  it("ignores edits when nothing is open", () => {
    expect(reduceDocument(closedDocument, { type: "edited", draft: draftOf(valid()) })).toBe(closedDocument);
  });
});

describe("the file changing on disk", () => {
  it("reloads a clean draft when the file is hand edited", () => {
    const opened = run([{ type: "opened", entry: valid() }]);
    const handEdited = valid("Changed in the IDE.");
    const state = reduceDocument(opened, { type: "listed", entries: [handEdited] });
    expect(state).toMatchObject({ draft: handEdited.workflow, dirty: false, fileChanged: false });
    expect(state.loads).toBe(opened.loads + 1);
  });

  it("keeps unsaved edits and flags the change when the file is hand edited under them", () => {
    const entry = valid();
    const edited = withInstruction(draftOf(entry), "Mine.");
    const state = run([
      { type: "opened", entry },
      { type: "edited", draft: edited },
      { type: "listed", entries: [valid("Changed in the IDE.")] },
    ]);
    expect(state).toMatchObject({ draft: edited, dirty: true, fileChanged: true });
  });

  it("clears the flag once the Designer saves over the hand edit", () => {
    const entry = valid();
    const edited = withInstruction(draftOf(entry), "Mine.");
    const state = run([
      { type: "opened", entry },
      { type: "edited", draft: edited },
      { type: "listed", entries: [valid("Changed in the IDE.")] },
      { type: "saved", entry: valid("Mine."), draft: edited },
    ]);
    expect(state).toMatchObject({ fileChanged: false, dirty: false });
  });

  it("clears the flag when the Designer reloads from the file", () => {
    const entry = valid();
    const handEdited = valid("Changed in the IDE.");
    const state = run([
      { type: "opened", entry },
      { type: "edited", draft: withInstruction(draftOf(entry), "Mine.") },
      { type: "listed", entries: [handEdited] },
      { type: "opened", entry: handEdited },
    ]);
    expect(state).toMatchObject({ draft: handEdited.workflow, dirty: false, fileChanged: false });
  });

  it("drops the draft when a hand edit leaves a file that fails the schema", () => {
    const state = run([
      { type: "opened", entry: valid() },
      { type: "listed", entries: [broken()] },
    ]);
    expect(state).toMatchObject({ id: "w", draft: null });
  });

  it("ignores other Workflows changing, and the open one disappearing from the list", () => {
    const opened = run([{ type: "opened", entry: valid() }]);
    expect(reduceDocument(opened, { type: "listed", entries: [valid(), valid("Other.", "other")] })).toBe(opened);
    expect(reduceDocument(opened, { type: "listed", entries: [valid("Other.", "other")] })).toBe(opened);
    expect(reduceDocument(closedDocument, { type: "listed", entries: [valid()] })).toBe(closedDocument);
  });
});

describe("deleting", () => {
  it("closes the document, and counts as a load so anything tied to the old draft goes stale", () => {
    const opened = run([{ type: "opened", entry: valid() }]);
    const state = reduceDocument(opened, { type: "deleted" });
    expect(state).toMatchObject({ id: null, draft: null, dirty: false });
    expect(state.loads).toBe(opened.loads + 1);
  });
});

describe("opening Run mode", () => {
  const draft = draftOf(valid());
  it("needs an open Workflow", () => {
    expect(runBlocker({ id: null, draft: null, problems: [], savedValid: undefined })).toBe("Open a Workflow first");
  });
  it("is refused while the draft has problems", () => {
    expect(runBlocker({ id: "w", draft, problems: [{ message: "x" }], savedValid: true })).toMatch(/problems/);
  });
  it("is refused while the saved file is not valid, even when the draft is fixed", () => {
    expect(runBlocker({ id: "w", draft, problems: [], savedValid: false })).toMatch(/save it/);
  });
  it("is refused for a file that can't be read as a Workflow", () => {
    expect(runBlocker({ id: "w", draft: null, problems: [], savedValid: false })).not.toBeNull();
  });
  it("is allowed once the draft and the saved file have no problems", () => {
    expect(runBlocker({ id: "w", draft, problems: [], savedValid: true })).toBeNull();
  });
});

describe("renaming a Model Profile", () => {
  const named = (model: string) =>
    parseWorkflow("w", `name: W\nsteps:\n  - { id: a, instruction: Do A., model: ${model} }\n`);

  it("takes the new name into the draft, and the file that was rewritten with it is no change", () => {
    const state = run([
      { type: "opened", entry: named("fast") },
      { type: "profileRenamed", from: "Fast", to: "quick" },
    ]);
    expect(state.draft!.steps[0]!.model).toBe("quick");
    expect(state.dirty).toBe(false);
    expect(run([{ type: "listed", entries: [named("quick")] }], state)).toBe(state);
  });

  it("keeps unsaved edits, without calling the rewritten file a change made elsewhere", () => {
    const entry = named("fast");
    const state = run([
      { type: "opened", entry },
      { type: "edited", draft: withInstruction(draftOf(entry), "Do it twice.") },
      { type: "profileRenamed", from: "fast", to: "quick" },
      { type: "listed", entries: [named("quick")] },
    ]);
    expect(state.draft!.steps[0]).toMatchObject({ model: "quick", instruction: "Do it twice." });
    expect(state).toMatchObject({ dirty: true, fileChanged: false });
  });

  it("forgets a change seen while the files were only half rewritten", () => {
    const entry = named("fast");
    const state = run([
      { type: "opened", entry },
      { type: "edited", draft: withInstruction(draftOf(entry), "Do it twice.") },
      { type: "profileRenamed", from: "fast", to: "quick" },
      { type: "listed", entries: [named("fast")] },
      { type: "listed", entries: [named("quick")] },
    ]);
    expect(state).toMatchObject({ dirty: true, fileChanged: false });
  });
});
