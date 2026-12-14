/** The Starting Files of one Benchmark Case in its form: the list of them, and adding, replacing and removing one. */
import { useRef } from "react";
import {
  putStartingFile,
  removeStartingFile,
  startingFilesOf,
  toBase64,
  type CaseForm,
} from "./benchmark-case-form.js";

/** The file being added: where it goes, and a file chosen or text pasted for its content. */
export interface FileEntry {
  path: string;
  file: File | null;
  text: string;
}

export const NO_ENTRY: FileEntry = { path: "", file: null, text: "" };

/** Something has been typed or chosen that is not yet in the list. */
export const entryStarted = ({ path, file, text }: FileEntry) => !!(path || file || text);

export function StartingFilesField({
  form,
  onChange,
  entry,
  onEntry,
}: {
  form: CaseForm;
  onChange(change: (form: CaseForm) => CaseForm): void;
  entry: FileEntry;
  onEntry(entry: FileEntry): void;
}) {
  const pathInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const files = startingFilesOf(form);
  const path = entry.path.trim();
  const replaces = files.some((f) => f.path === path);

  async function add() {
    if (!path) return pathInput.current?.focus();
    const bytes = entry.file ? new Uint8Array(await entry.file.arrayBuffer()) : new TextEncoder().encode(entry.text);
    const content = toBase64(bytes);
    onChange((now) => putStartingFile(now, path, content));
    onEntry(NO_ENTRY);
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <fieldset>
      <legend>Starting Files</legend>
      {files.length === 0 ? (
        <p>None yet. A Benchmark Case needs at least one.</p>
      ) : (
        <ul className="starting-files">
          {files.map((f) => (
            <li key={f.path}>
              <code>{f.path}</code>
              {f.change && <small> ({f.change} when saved)</small>}
              <button
                type="button"
                aria-label={`Replace ${f.path}`}
                onClick={() => {
                  onEntry({ ...NO_ENTRY, path: f.path });
                  pathInput.current?.focus();
                }}
              >
                Replace
              </button>
              <button
                type="button"
                aria-label={`Remove ${f.path}`}
                onClick={() => onChange((now) => removeStartingFile(now, f.path))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <label>
        Path in the Trial repository
        <input
          ref={pathInput}
          type="text"
          placeholder="src/index.js"
          value={entry.path}
          onChange={(e) => onEntry({ ...entry, path: e.target.value })}
          // Enter adds the file, and does not save the Case.
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            void add();
          }}
        />
      </label>
      <label>
        Content from a file
        <input
          ref={fileInput}
          type="file"
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            // The file's own name, unless a path was typed.
            const named = !entry.path || entry.path === entry.file?.name;
            onEntry({ ...entry, file, path: named && file ? file.name : entry.path });
          }}
        />
      </label>
      {!entry.file && (
        <label>
          Or paste its content
          <textarea value={entry.text} onChange={(e) => onEntry({ ...entry, text: e.target.value })} />
        </label>
      )}
      <button type="button" onClick={() => void add()}>
        {replaces ? "Replace Starting File" : "Add Starting File"}
      </button>
      <small>Written into the Benchmark's folder when you save the Benchmark Case, for you to commit.</small>
    </fieldset>
  );
}
