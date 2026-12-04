import { describe, expect, it } from "vitest";
import { WorkflowSchema } from "../../src/engine/workflow-schema.js";
import type { ToolCall } from "../../src/ui/run-model.js";
import { skillRows, toolRows } from "../../src/ui/run/anatomy-marks.js";

const step = (extra: object) =>
  WorkflowSchema.parse({ name: "W", steps: [{ id: "a", instruction: "A", model: { name: "m" }, ...extra }] }).steps[0]!;
const call = (tool: string, refused = false): ToolCall => ({ step: "a", tool, args: {}, output: "", refused });

describe("skillRows", () => {
  const declared = step({ skills: { required: ["release"], available: ["lint", "docs"] } });

  it("marks each declared skill loaded or not, and adds a row for each one refused", () => {
    expect(skillRows(declared, { loaded: ["release", "release", "lint"], refused: ["deploy", "deploy"] })).toEqual([
      { name: "docs", loading: "available", mark: "Not loaded" },
      { name: "lint", loading: "available", mark: "Loaded" },
      { name: "release", loading: "required", mark: "Loaded" },
      { name: "deploy", mark: "Refused" },
    ]);
  });

  it("counts refused Skill Script calls on their skill, adding a row for one the Step doesn't declare", () => {
    const visit = { loaded: ["release"], refused: [], refusedScripts: ["release", "release", "deploy"] };
    expect(skillRows(declared, visit)).toEqual([
      { name: "docs", loading: "available", mark: "Not loaded" },
      { name: "lint", loading: "available", mark: "Not loaded" },
      { name: "release", loading: "required", mark: "Loaded", refusedScripts: 2 },
      { name: "deploy", mark: "Not loaded", refusedScripts: 1 },
    ]);
  });

  it("has no marks where there is no Visit to read them from", () => {
    expect(skillRows(declared, undefined).map((r) => r.mark)).toEqual([undefined, undefined, undefined]);
  });

  it("still lists what was loaded when the Step can't be read back", () => {
    expect(skillRows(undefined, { loaded: ["lint"], refused: [] })).toEqual([{ name: "lint", mark: "Loaded" }]);
  });
});

describe("toolRows", () => {
  const declared = step({ mcpTools: [{ server: "demo", tool: "echo" }], files: { write: true }, shell: true });

  it("counts each declared Tool's calls under the names the model was offered, with refusals", () => {
    const calls = [call("demo__echo"), call("read_file"), call("edit_file", true), call("search")];
    expect(toolRows(declared, calls)).toEqual([
      { label: "demo / echo", calls: 1, refused: 0 },
      { label: "Read and write", calls: 3, refused: 1 },
      { label: "Shell", calls: 0, refused: 0 },
    ]);
  });

  it("adds a row for a Tool that was asked for but not declared, and leaves Skill Scripts to their skill", () => {
    const calls = [call("write_file", true), call("run_script"), call("run_script", true)];
    expect(toolRows(step({ files: { write: false } }), calls)).toEqual([
      { label: "Read files", calls: 0, refused: 0 },
      { label: "write_file", calls: 1, refused: 1 },
    ]);
  });

  it("has no counts where there is no Visit to read them from", () => {
    expect(toolRows(declared, undefined)).toEqual([
      { label: "demo / echo" },
      { label: "Read and write" },
      { label: "Shell" },
    ]);
  });
});
