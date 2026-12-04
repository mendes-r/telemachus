import type { Inventory } from "../../engine/index.js";
import type { Step, Workflow } from "../../engine/workflow-schema.js";
import { SkillScriptList } from "../skill-script-list.js";
import * as form from "./form-state.js";
import { Picker, RowText, type PickerItem } from "./picker.js";
import { mcpToolOptions, serverProblem, skillOptions, type SkillOption } from "./pickers.js";

/** The Skills and Tools of a Step: only what is attached is listed, each list with its picker. */
type Props = {
  workflow: Workflow;
  inventory: Inventory | null;
  step: Step;
  onChange: (next: Workflow) => void;
};

const SCRIPTS_MARKER = "has scripts · trusted code";

const conflictReason = (s: SkillOption) =>
  s.conflictPaths.length ? `conflict: defined differently in ${s.conflictPaths.join(", ")}` : null;

function SkillDetails({ skill }: { skill: SkillOption }) {
  return (
    <>
      <p>{skill.description}</p>
      <p>
        <code>{skill.path}</code>
      </p>
      <pre>{skill.content}</pre>
      {skill.scripts.length > 0 && (
        <>
          <SkillScriptList skill={skill.name} scripts={skill.scripts} />
          <p>
            Skill Scripts are trusted code: they run without the shell Tool, and file path limits don't apply to them.
          </p>
        </>
      )}
    </>
  );
}

const skillRow = (name: string, skill: SkillOption | undefined) => ({
  name,
  line: skill?.description ?? "",
  marker: skill && skill.scripts.length > 0 ? SCRIPTS_MARKER : undefined,
  details: skill && <SkillDetails skill={skill} />,
});

const RemoveButton = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button type="button" aria-label={`Remove ${name}`} onClick={onClick}>
    Remove
  </button>
);

const LOADINGS = [
  { value: "required", label: "Always loaded" },
  { value: "available", label: "On demand" },
] as const;

export function SkillsPart({ workflow, inventory, step, onChange }: Props) {
  const options = inventory ? skillOptions(inventory) : [];
  const attached = [...new Set([...step.skills.required, ...step.skills.available])].sort((a, b) => a.localeCompare(b));
  const set = (name: string, loading: form.SkillLoading | undefined) =>
    onChange(form.setSkill(workflow, step.id, name, loading));
  return (
    <section aria-label="Skills" className="step-part" tabIndex={-1}>
      <h3>Skills</h3>
      <Picker
        label="Add skill"
        search="Search skills"
        items={options
          .filter((s) => !attached.includes(s.name))
          .map((s) => ({
            ...skillRow(s.name, s),
            reason: conflictReason(s),
            onAdd: () => set(s.name, "required"),
          }))}
      />
      {attached.length === 0 && <p className="hint">A Skill tells the model how to do a kind of task.</p>}
      <ul className="rows">
        {attached.map((name) => {
          const skill = options.find((s) => s.name === name);
          const loading = step.skills.required.includes(name) ? "required" : "available";
          return (
            <li key={name} aria-label={name}>
              <RowText
                {...skillRow(name, skill)}
                reason={skill ? conflictReason(skill) : inventory && "not in the Inventory"}
              />
              <RemoveButton name={name} onClick={() => set(name, undefined)} />
              <div role="radiogroup" aria-label={`Loading of ${name}`} className="switch">
                {LOADINGS.map((l) => (
                  <label key={l.value}>
                    <input
                      type="radio"
                      name={`loading-${name}`}
                      checked={loading === l.value}
                      onChange={() => set(name, l.value)}
                    />{" "}
                    {l.label}
                  </label>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const FILES_LINE = "Read and search files in the Run's worktree.";
const WRITE_LINE = "Also write and edit files.";
const SHELL_LINE = "Run commands in the Run's worktree.";

export function ToolsPart({ workflow, inventory, step, onChange }: Props) {
  const options = inventory ? mcpToolOptions(inventory) : [];
  const mcpName = (server: string, tool: string) => `${server} / ${tool}`;
  const isAttached = (server: string, tool: string) =>
    step.mcpTools.some((t) => t.server === server && t.tool === tool);
  const setMcp = (ref: { server: string; tool: string }, on: boolean) =>
    onChange(form.toggleMcpTool(workflow, step.id, ref, on));
  const setFiles = (access: Step["files"]) => onChange(form.setFiles(workflow, step.id, access));
  const setShell = (shell: true | undefined) => onChange(form.patchStep(workflow, step.id, { shell }));
  const details = (description: string, paths: string[]) => (
    <>
      <p>{description}</p>
      {paths.map((p) => (
        <p key={p}>
          <code>{p}</code>
        </p>
      ))}
    </>
  );

  const items: PickerItem[] = [];
  if (!step.files)
    items.push(
      { name: "Read files", line: FILES_LINE, onAdd: () => setFiles({ write: false, paths: [] }) },
      { name: "Read and write", line: WRITE_LINE, onAdd: () => setFiles({ write: true, paths: [] }) },
    );
  if (!step.shell) items.push({ name: "Shell", line: SHELL_LINE, onAdd: () => setShell(true) });
  for (const o of options) {
    if (o.tool === null) {
      items.push({
        name: o.server,
        line: "MCP server",
        reason: serverProblem(o),
        details: details(o.note ?? "", o.paths),
      });
    } else if (!isAttached(o.server, o.tool)) {
      const ref = { server: o.server, tool: o.tool };
      items.push({
        name: mcpName(o.server, o.tool),
        line: o.description.split("\n")[0]!,
        details: details(o.description, o.paths),
        onAdd: () => setMcp(ref, true),
      });
    }
  }

  return (
    <section aria-label="Tools" className="step-part" tabIndex={-1}>
      <h3>Tools</h3>
      <Picker label="Add Tool" search="Search Tools" items={items} />
      {!step.files && !step.shell && step.mcpTools.length === 0 && (
        <p className="hint">A Tool lets the model act, such as reading files.</p>
      )}
      <ul className="rows">
        {step.mcpTools.map((t) => {
          const name = mcpName(t.server, t.tool);
          const found = options.find((o) => o.server === t.server && o.tool === t.tool);
          const server = options.find((o) => o.server === t.server && o.tool === null);
          const reason =
            !inventory || found
              ? null
              : [`not available in the Inventory`, server && serverProblem(server)].filter(Boolean).join(". Server ");
          return (
            <li key={name} aria-label={name}>
              <RowText
                name={name}
                line={found?.description.split("\n")[0] ?? ""}
                details={found && details(found.description, found.paths)}
                reason={reason}
              />
              <RemoveButton name={name} onClick={() => setMcp(t, false)} />
            </li>
          );
        })}
        {step.files && (
          <li aria-label="File access">
            <RowText name="File access" line={step.files.write ? WRITE_LINE : FILES_LINE} />
            <RemoveButton name="File access" onClick={() => setFiles(undefined)} />
            <div className="row-fields">
              <label>
                Access{" "}
                <select
                  value={step.files.write ? "write" : "read"}
                  onChange={(e) => setFiles({ write: e.target.value === "write", paths: step.files!.paths })}
                >
                  <option value="read">Read files</option>
                  <option value="write">Read and write</option>
                </select>
              </label>
              <label>
                Path patterns (one per line)
                <br />
                <textarea
                  rows={3}
                  cols={40}
                  defaultValue={step.files.paths.join("\n")}
                  key={step.id}
                  onChange={(e) => setFiles({ write: step.files!.write, paths: form.parsePaths(e.target.value) })}
                />
              </label>
            </div>
          </li>
        )}
        {step.shell && (
          <li aria-label="Shell">
            <RowText name="Shell" line={SHELL_LINE} />
            <RemoveButton name="Shell" onClick={() => setShell(undefined)} />
          </li>
        )}
      </ul>
    </section>
  );
}
