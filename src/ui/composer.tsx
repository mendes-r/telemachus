import { useId, useRef, type ReactNode } from "react";
import { IMAGE_TYPES } from "../engine/answer-image-rules.js";
import { hasFiles } from "./dropped-files.js";
import type { Attachments } from "./use-attachments.js";

/**
 * The box a person writes in at the foot of a side panel, with its buttons inside it. It grows with its text. Enter
 * sends when `onSend` is given, and Shift+Enter makes a new line. With `attachments`, images can be dropped on it,
 * pasted into it or picked.
 */
export function Composer({
  label,
  placeholder = label,
  value,
  onChange,
  onSend,
  attachments,
  children,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  onSend?: () => void;
  attachments?: Attachments;
  /** Its buttons. */
  children: ReactNode;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const why = useId();
  const closed = attachments?.closed;
  return (
    <div
      className="composer"
      onDragOver={(e) => {
        if (!attachments || !hasFiles(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = closed ? "none" : "copy";
      }}
      onDrop={(e) => {
        if (!attachments || !hasFiles(e.dataTransfer)) return;
        e.preventDefault();
        attachments.add([...e.dataTransfer.files]);
      }}
    >
      {attachments && attachments.images.length > 0 && (
        <ul className="composer-images" aria-label="Attached images">
          {attachments.images.map(({ id, name, url }) => (
            <li key={id}>
              <img src={url} alt={name} />
              <button
                type="button"
                className="icon-only"
                aria-label={`Remove ${name}`}
                onClick={() => {
                  attachments.remove(id);
                  // The button that had the focus is gone.
                  box.current?.focus();
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={box}
        aria-label={label}
        placeholder={placeholder}
        rows={3}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Not while an input method is composing.
          if (!onSend || e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onSend();
        }}
        onPaste={(e) => {
          const files = [...e.clipboardData.files];
          // Text copied from a document comes with a picture of itself: it is the text that is meant.
          if (!attachments || files.length === 0 || e.clipboardData.getData("text/plain")) return;
          e.preventDefault();
          attachments.add(files);
        }}
      />
      {attachments && (
        <>
          {attachments.refused && (
            <p role="alert" className="composer-refused">
              {attachments.refused}
            </p>
          )}
          {closed && (
            <p id={why} className="composer-note">
              Images can't be attached: {closed}.
            </p>
          )}
        </>
      )}
      <div className="side-panel-actions">
        {attachments && (
          <>
            <input
              ref={picker}
              type="file"
              hidden
              multiple
              accept={IMAGE_TYPES.join(",")}
              onChange={(e) => {
                attachments.add([...(e.target.files ?? [])]);
                // The same file can be picked again after it was removed.
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="composer-attach"
              // Not `disabled`, which would take it, and the reason with it, out of the keyboard's reach.
              aria-disabled={!!closed}
              aria-describedby={closed ? why : undefined}
              onClick={() => !closed && picker.current?.click()}
            >
              Attach images
            </button>
          </>
        )}
        {children}
      </div>
    </div>
  );
}
