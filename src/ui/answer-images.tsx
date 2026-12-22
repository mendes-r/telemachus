import { useEffect, useRef, useState } from "react";
import { imageCount } from "../engine/answer-image-rules.js";

function Enlarged({ name, url, onClose }: { name: string; url: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Not every environment has dialogs.
  useEffect(() => ref.current?.showModal?.(), []);
  return (
    <dialog
      ref={ref}
      className="enlarged-image"
      aria-label={name}
      onClose={onClose}
      // Esc closes this alone.
      onKeyDown={(e) => e.key === "Escape" && e.stopPropagation()}
    >
      <button type="button" onClick={() => ref.current?.close()}>
        Close
      </button>
      <img src={url} alt={name} />
    </dialog>
  );
}

/**
 * The images of an Answer in the feed. They are kept only while the Run is unfinished, and not across a restart of
 * Telemachus: after that, how many there were is all that is left.
 */
export function AnswerImages({ urls, over }: { urls: string[]; over: boolean }) {
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  if (over || gone) return <p className="feed-note">{imageCount(urls.length)}, no longer kept</p>;
  const name = (i: number) =>
    urls.length > 1 ? `Image ${i + 1} of ${urls.length} in the answer` : "Image in the answer";
  return (
    <div className="feed-images">
      {urls.map((url, i) => (
        <button key={url} type="button" aria-haspopup="dialog" title="Open larger" onClick={() => setOpen(i)}>
          <img src={url} alt={name(i)} onError={() => setGone(true)} />
        </button>
      ))}
      {open !== null && <Enlarged name={name(open)} url={urls[open]!} onClose={() => setOpen(null)} />}
    </div>
  );
}
