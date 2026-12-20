/**
 * The one place every mode shows its messages: a sign at the top right of the window that holds every Notice and the
 * open Workflow's problems. It takes no room until there is something to say. A new message opens its list and makes
 * it pulse, so it is not missed; a click elsewhere or Esc closes it again, so it never stays over a control. The
 * Workflow's problems, checked again after each edit, open it only when asked to. Errors and warnings are announced at
 * once, infos politely, whether it is open or not.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { placedNotices, type PlacedNotice } from "./notice.js";

/** How long an info counts as new. It stays in the list after, for as long as its owner shows it. */
export const INFO_FRESH_MS = 4000;

const RANK = { problems: 3, error: 2, warning: 1, info: 0 } as const;

const keyOf = (n: PlacedNotice) => `${n.id}@${n.arrived}`;

/** In the order the list shows them: problems, then errors, warnings and infos, the newest first; each message once. */
export function shownNotices(all: readonly PlacedNotice[], putAway: ReadonlySet<string>): PlacedNotice[] {
  const seen = new Set<string>();
  return [...all]
    .sort((a, b) => RANK[b.level] - RANK[a.level] || b.arrived - a.arrived)
    .filter((n) => {
      if (putAway.has(keyOf(n))) return false;
      const same = n.text ? `${n.level}:${n.text}` : n.id;
      if (seen.has(same)) return false;
      seen.add(same);
      return true;
    });
}

const isFresh = (n: PlacedNotice, now: number) => n.level !== "info" || now - n.arrived < INFO_FRESH_MS;

/**
 * An open modal dialog puts everything else out of reach, so the sign goes inside it while it is open: into the place
 * it keeps for it (`data-notice-slot`), or else at its end.
 */
function useModalHost(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const doc = document;
    const find = () => {
      // A page torn down without unmounting (as tests may) has nothing left to update.
      if (typeof window === "undefined") return observer.disconnect();
      const dialog = doc.querySelector<HTMLDialogElement>("dialog[open]");
      setHost(dialog?.querySelector<HTMLElement>("[data-notice-slot]") ?? dialog);
    };
    const observer = new MutationObserver(find);
    find();
    observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    return () => observer.disconnect();
  }, []);
  return host;
}

const Triangle = (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M12 4l9 16H3zM12 10v4M12 17v.5" />
  </svg>
);
const Info = (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v6M12 7.5v.5" />
  </svg>
);

export function NoticeSign() {
  const all = useSyncExternalStore(placedNotices.subscribe, placedNotices.get);
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [pulsing, setPulsing] = useState(false);
  const seen = useRef(new Set<string>());
  const toggle = useRef<HTMLButtonElement>(null);
  const host = useModalHost();
  const aside = useRef<HTMLElement>(null);

  // The list is a popup: it closes on a click anywhere else, and when the sign moves into or out of a dialog, so it
  // never stays over a control.
  const [shownIn, setShownIn] = useState(host);
  if (shownIn !== host) {
    setShownIn(host);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!aside.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const shown = shownNotices(all, putAway);
  const fresh = shown.filter((n) => isFresh(n, now));

  // Arrivals: a pulse, and the list opens for a new message, or for problems that ask for it. Focus stays put.
  const arrivals = shown.map(keyOf).join("|");
  useEffect(() => {
    const t = Date.now();
    setNow(t);
    const arrived = shown.filter((n) => !seen.current.has(keyOf(n)));
    arrived.forEach((n) => seen.current.add(keyOf(n)));
    if (arrived.length === 0) return;
    setPulsing(true);
    if (arrived.some((n) => n.level !== "problems" || n.open)) setOpen(true);
    // `arrivals` stands for `shown`, which is new on every render.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivals]);

  // An info stops counting as new a few seconds after it arrives.
  const nextStale = Math.min(
    ...shown
      .filter((n) => n.level === "info")
      .map((n) => n.arrived + INFO_FRESH_MS - now)
      .filter((ms) => ms > 0),
  );
  useEffect(() => {
    if (!Number.isFinite(nextStale)) return;
    const timer = setTimeout(() => setNow(Date.now()), nextStale);
    return () => clearTimeout(timer);
  }, [nextStale]);

  // With nothing left to show, the list closes, so the next message does not open it.
  if (shown.length === 0 && open) setOpen(false);

  const putAwayOne = (n: PlacedNotice) => {
    if (n.onDismiss) n.onDismiss();
    else setPutAway(new Set(putAway).add(keyOf(n)));
  };
  const close = () => {
    setOpen(false);
    toggle.current?.focus();
  };

  const worst: PlacedNotice["level"] | "none" = fresh.length > 0 ? fresh[0]!.level : "none";
  // The name stays "Messages", so it can be found by; each message is announced as it arrives.
  const summary =
    fresh.length === 0 ? "Messages" : `Messages: ${fresh.length} new ${fresh.length === 1 ? "message" : "messages"}`;
  const announced = (levels: PlacedNotice["level"][]) =>
    shown.filter((n) => levels.includes(n.level)).map((n) => <p key={keyOf(n)}>{n.text}</p>);

  const sign = (
    <aside
      ref={aside}
      className="notice-sign"
      aria-label="Messages"
      data-worst={worst}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        close();
      }}
    >
      {/* Present before anything arrives, so that what does is announced. */}
      <div role="alert" className="visually-hidden">
        {announced(["error", "warning"])}
      </div>
      <div role="status" className="visually-hidden">
        {announced(["info"])}
      </div>
      {shown.length > 0 && (
        <button
          ref={toggle}
          type="button"
          className={`notice-sign-toggle${pulsing ? " pulse" : ""}`}
          onAnimationEnd={() => setPulsing(false)}
          aria-label="Messages"
          title={summary}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {worst === "info" || worst === "none" ? Info : Triangle}
          {fresh.length > 0 && <span aria-hidden="true">{fresh.length}</span>}
        </button>
      )}
      {open && shown.length > 0 && (
        <ul className="notice-sign-list">
          {shown.map((n) => (
            <li
              key={keyOf(n)}
              className={["notice", `notice-${n.level}`, n.className].filter(Boolean).join(" ")}
              data-level={n.level}
            >
              <div className="notice-body">{n.content}</div>
              {n.action}
              {n.level !== "problems" && (
                <button type="button" className="notice-dismiss" aria-label="Dismiss" onClick={() => putAwayOne(n)}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
  return host ? createPortal(sign, host) : sign;
}
