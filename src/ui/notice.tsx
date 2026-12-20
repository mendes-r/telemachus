/**
 * A message to the Designer or Operator about an error, a warning or something worth knowing. A Notice is not shown
 * where it is rendered: it is put in the one place every mode shows its messages, the Notice sign at the top right of
 * the window (see notice-sign.tsx). It stays there for as long as its owner renders it.
 */
import { useEffect, useId, useLayoutEffect, type ReactNode } from "react";

export type NoticeLevel = "info" | "warning" | "error";

export interface NoticeProps {
  level: NoticeLevel;
  children: ReactNode;
  /** A control that deals with the cause, such as a button that opens Settings. */
  action?: ReactNode;
  /** Given, the Notice has a dismiss button. Without it the Designer can still put it away until it changes. */
  onDismiss?: () => void;
  /** Names the Notice, so that two owners of the same message show it once. */
  id?: string;
  className?: string;
}

/** What the sign holds: a Notice, or the open Workflow's problems. */
export interface PlacedNotice {
  id: string;
  level: NoticeLevel | "problems";
  content: ReactNode;
  /** The message as text: a Notice that says something new again counts as new, and duplicates are shown once. */
  text: string;
  action?: ReactNode;
  onDismiss?: () => void;
  className?: string;
  /** Asks the sign to open when this arrives, where there is nothing else to look at. */
  open?: boolean;
  /** When the message, as it reads now, first arrived. */
  arrived: number;
}

let placed: PlacedNotice[] = [];
const listeners = new Set<() => void>();

function put(notice: Omit<PlacedNotice, "arrived">) {
  const before = placed.find((n) => n.id === notice.id);
  const arrived = before && before.text === notice.text ? before.arrived : Date.now();
  placed = [...placed.filter((n) => n.id !== notice.id), { ...notice, arrived }];
  listeners.forEach((l) => l());
}

function take(id: string) {
  if (!placed.some((n) => n.id === id)) return;
  placed = placed.filter((n) => n.id !== id);
  listeners.forEach((l) => l());
}

/** For the sign: what it holds now, and a way to hear of changes. */
export const placedNotices = {
  get: () => placed,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Puts something in the sign while the caller renders it with a value, and takes it out when not. */
export function usePlacedNotice(notice: Omit<PlacedNotice, "arrived"> | null) {
  const id = notice?.id;
  // Every render, so the sign shows the message and its action as they are now. When the caller stops giving one,
  // `id` changes and the effect below takes the old one out.
  useLayoutEffect(() => {
    if (notice) put(notice);
  });
  useEffect(
    () => () => {
      if (id) take(id);
    },
    [id],
  );
}

/** The text of a message, for comparing two of them. */
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object" && "props" in node) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

export function Notice({ level, children, action, onDismiss, id, className }: NoticeProps) {
  const own = useId();
  usePlacedNotice({ id: id ?? own, level, content: children, text: textOf(children), action, onDismiss, className });
  return null;
}
