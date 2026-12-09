import { describe, expect, it } from "vitest";
import { parseWorkflow, toFileForm } from "../../src/engine/workflows.js";

const read = (output: string, transitions = "[{ from: a, to: b, guard: { type: output-schema } }]") =>
  parseWorkflow(
    "w",
    `
name: Old
steps:
  - { id: a, instruction: x, model: { name: m }, output: ${output} }
  - { id: b, instruction: y, model: { name: m } }
  - { id: c, instruction: z, model: { name: m } }
transitions: ${transitions}
`,
  );

describe("a Workflow written with a JSON schema", () => {
  it("reads as Output fields, without the schema Guard", () => {
    const { workflow } = read(
      `{ type: json, schema: { type: object, required: [title], properties: {
        title: { type: string, description: Short },
        size: { type: string, enum: [s, l] },
        done: { type: boolean },
        tags: { type: array, items: { type: string } },
        tickets: { type: array, items: { type: object, required: [id], properties: { id: { type: integer } } } }
      } } }`,
    );
    expect(workflow?.steps[0]!.output.fields).toEqual([
      { name: "title", type: "text", description: "Short", required: true },
      { name: "size", type: "choice", options: ["s", "l"], required: false },
      { name: "done", type: "yes-no", required: false },
      { name: "tags", type: "list", required: false },
      { name: "tickets", type: "list", required: false, fields: [{ name: "id", type: "number", required: true }] },
    ]);
    expect(workflow?.transitions).toEqual([{ from: "a", to: "b" }]);
  });

  it("turns `next` on a branching Step into the deciding choice, and writes the new form", () => {
    const entry = read(
      "{ type: json, schema: { type: object, properties: { next: { type: string } } } }",
      "[{ from: a, to: b }, { from: a, to: c }]",
    );
    expect(entry.valid).toBe(true);
    const file = toFileForm(entry.workflow!);
    expect((file.steps as unknown[])[0]).toMatchObject({
      output: { fields: [{ name: "next", type: "choice", options: ["b", "c"] }] },
      decidedBy: "next",
    });
    expect(file.transitions).toEqual([
      { from: "a", to: "b", when: ["b"] },
      { from: "a", to: "c", when: ["c"] },
    ]);
  });

  it.each([
    ["a nested object", "{ meta: { type: object } }", 'type "object" on property "meta"'],
    ["a constraint", "{ title: { type: string, maxLength: 5 } }", '"maxLength" on property "title"'],
  ])("is refused, naming the Step, for %s", (_name, properties, reason) => {
    const entry = read(`{ type: json, schema: { type: object, properties: ${properties} } }`);
    expect(entry.workflow).toBeUndefined();
    expect(entry.problems?.[0]).toContain('Step "a"');
    expect(entry.problems?.[0]).toContain(reason);
  });
});
