import { useEffect, useRef } from "react";
import { ModelFields } from "../editor/model-fields.js";
import type { useGuide } from "./use-guide.js";

/** The Guide's dock panel: its model, the conversation, and the field to ask in. */
export function GuidePanel({ guide }: { guide: ReturnType<typeof useGuide> }) {
  const latest = useRef<HTMLDivElement>(null);
  useEffect(() => {
    latest.current?.scrollIntoView({ block: "nearest" });
  }, [guide.messages.length, guide.error]);
  const { choice } = guide;

  return (
    <div className="guide">
      <ModelFields label="Guide model" value={choice} onChange={guide.choose} />
      <div role="log" aria-label="Conversation" className="guide-conversation">
        {guide.messages.length === 0 && (
          <p className="guide-hint">Ask how to do something in the editor, or how to design a Workflow.</p>
        )}
        {guide.messages.map((message, i) => (
          <div key={i} className={`guide-message ${message.role}`}>
            <strong>{message.role === "designer" ? "You" : "Guide"}</strong>
            <p>{message.text}</p>
          </div>
        ))}
        <div ref={latest} />
      </div>
      {guide.pending && <p role="status">The Guide is answering…</p>}
      {guide.error && (
        <p role="alert" className="guide-error">
          {guide.error}{" "}
          <button type="button" disabled={!choice.provider || !choice.name.trim()} onClick={guide.retry}>
            Try again
          </button>
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          guide.ask();
        }}
      >
        <label>
          Your question{" "}
          <textarea
            rows={3}
            value={guide.text}
            onChange={(e) => guide.setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter makes a new line. Not while an input method is composing.
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              guide.ask();
            }}
          />
        </label>
        <button type="submit" className="primary" disabled={!guide.canSend}>
          Send
        </button>
      </form>
    </div>
  );
}
