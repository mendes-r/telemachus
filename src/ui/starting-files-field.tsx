/**
 * A Case's Starting Files, or its hidden files, in its form: the list of them, and adding, replacing and removing one.
 */
import { useRef } from "react";
import { filesOf, putFile, removeFile, toBase64, type CaseForm, type FileKind } from "./benchmark-case-form.js";

/** The file being added: where it goes, and a file chosen or text pasted for its content. */
export interface FileEntry {
  path: string;
  file: File | null;
  text: string;
}

export const NO_ENTRY: FileEntry = { path: "", file: null, text: "" };

/** Something has been typed or chosen that is not yet in the list. */
export const entryStarted = ({ path, file, text }: FileEntry) => !!(path || file || text);

const WORDS: Record<FileKind, { legend: string; one: string; none: string; note: string; example: string }> = {
  files: {
    legend: "Starting Files",
    one: "Starting File",
    none: "None yet. A Benchmark Case needs at least one.",
    note: "What the Trial starts from instead of a commit.",
    example: "src/index.js",
  },
  hidden: {
    legend: "Hidden files",
    one: "hidden file",
    none: "None.",
    note: "What the Grader reads but the Trial must never see, such as tests: copied into the Trial repository once the Trial is over.",
    example: "check/answer.test.js",
  },
};

export function StartingFilesField({
  which = "files",
  form,
  onChange,
  entry,
  onEntry,
}: {
  which?: FileKind;
  form: CaseForm;
  onChange(change: (form: CaseForm) => CaseForm): void;
  entry: FileEntry;
  onEntry(entry: FileEntry): void;
}) {
  const words = WORDS[which];
  const pathInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const files = filesOf(form, which);
  const path = entry.path.trim();
  const replaces = files.some((f) => f.path === path);

  async function add() {
    if (!path) return pathInput.current?.focus();
    const bytes = entry.file ? new Uint8Array(await entry.file.arrayBuffer()) : new TextEncoder().encode(entry.text);
    const content = toBase64(bytes);
    onChange((now) => putFile(now, which, path, content));
    onEntry(NO_ENTRY);
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <fieldset aria-label={words.legend}>
      <legend>{words.legend}</legend>
      <p className="field-note">{words.note}</p>
      {files.length === 0 ? (
        <p>{words.none}</p>
      ) : (
        <ul className="starting-files">
          {files.map((f) => (
            <li key={f.path}>
              <code>{f.path}</code>
              {f.change && <small> ({f.change} when saved)</small>}
              <span className="file-actions">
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
                  onClick={() => onChange((now) => removeFile(now, which, f.path))}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <label>
        Path in the Trial repository
        <input
          ref={pathInput}
          type="text"
          placeholder={words.example}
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
        {replaces ? `Replace ${words.one}` : `Add ${words.one}`}
      </button>
      <small>Written into the Benchmark&apos;s folder when you save the Benchmark Case, for you to commit.</small>
    </fieldset>
  );
}
