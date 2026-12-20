import type { SkillDocument } from "./use-skill-document.js";
import { Notice } from "../notice.js";

/** The skill editor shown in the Outline when a skill is selected in the Inventory. Saves with its own Save, never the Workflow's. */
export function SkillPanel({ doc }: { doc: SkillDocument }) {
  const { path, draft, editable, reason, otherPaths, otherFiles, dirty, fileChanged, status } = doc;
  if (!path || !draft) return null;
  const others = otherPaths.filter((p) => p !== path);
  return (
    <section aria-label="Skill editor">
      <p className="skill-path">
        <code>{path}</code>
      </p>
      {others.length > 0 && (
        <p className="skill-conflict">
          Also defined at{" "}
          {others.map((p) => (
            <code key={p}>{p}</code>
          ))}
          . The other copies are not changed by saving here.
        </p>
      )}
      {!editable ? (
        <>
          <p>{reason} Edit it in a text editor instead.</p>
          <p>
            Name <code>{draft.name}</code>
          </p>
          <p>
            Description <code>{draft.description}</code>
          </p>
          <textarea readOnly value={draft.body} className="skill-body" aria-label="Body" />
        </>
      ) : (
        <>
          <p>
            <label>
              Name
              <input value={draft.name} onChange={(e) => doc.edit({ ...draft, name: e.target.value })} />
            </label>
          </p>
          <p>
            <label>
              Description
              {/* A description is one line in the skill's file; the field wraps it so all of it can be read. */}
              <textarea
                className="one-line"
                rows={2}
                value={draft.description}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault();
                }}
                onChange={(e) => doc.edit({ ...draft, description: e.target.value.replace(/[\r\n]+/g, " ") })}
              />
            </label>
          </p>
          <p>
            <label>
              Body
              <textarea
                className="skill-body"
                value={draft.body}
                onChange={(e) => doc.edit({ ...draft, body: e.target.value })}
              />
            </label>
          </p>
          <p className="skill-actions">
            <button type="button" className="primary" onClick={() => void doc.save()} disabled={!dirty}>
              Save
            </button>
            {status && <span role="status">{status}</span>}
          </p>
        </>
      )}
      {fileChanged && (
        <Notice
          level="warning"
          action={
            <button type="button" onClick={doc.reload}>
              Reload from file
            </button>
          }
        >
          The file changed on disk. Save overwrites it; reloading drops your edits.
        </Notice>
      )}
      {otherFiles.length > 0 && (
        <>
          <h4>Other files in this skill's folder</h4>
          <ul className="skill-other-files" aria-label="Other files in this skill's folder">
            {otherFiles.map((f) => (
              <li key={f}>
                <code>{f}</code>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
