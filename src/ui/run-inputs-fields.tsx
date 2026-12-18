/** The Run Inputs a Benchmark declares, as fields to add, change and remove them. */
import type { RunInputDecl } from "../engine/workflow-schema.js";

export const NEW_INPUT: RunInputDecl = { name: "", type: "string", required: true };

export function RunInputsFields({
  inputs,
  onChange,
}: {
  inputs: RunInputDecl[];
  onChange(inputs: RunInputDecl[]): void;
}) {
  const change = (at: number, changes: Partial<RunInputDecl>) =>
    onChange(inputs.map((input, i) => (i === at ? { ...input, ...changes } : input)));
  return (
    <>
      {inputs.map((input, i) => (
        <fieldset key={i} className="run-input">
          <legend>Run Input {i + 1}</legend>
          <label>
            Run Input name
            <input type="text" required value={input.name} onChange={(e) => change(i, { name: e.target.value })} />
          </label>
          <label>
            Run Input type
            <select value={input.type} onChange={(e) => change(i, { type: e.target.value as RunInputDecl["type"] })}>
              <option value="string">string</option>
              <option value="number">number</option>
              <option value="boolean">boolean</option>
            </select>
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={input.required}
              onChange={(e) => change(i, { required: e.target.checked })}
            />
            Required
          </label>
          <button type="button" onClick={() => onChange(inputs.filter((_, at) => at !== i))}>
            Remove Run Input
          </button>
        </fieldset>
      ))}
      <button type="button" onClick={() => onChange([...inputs, NEW_INPUT])}>
        Add Run Input
      </button>
    </>
  );
}
