import type { Measure } from "../engine/index.js";
import { PROVIDER_LABELS, type ResolvedModel } from "../engine/model-profile.js";

/**
 * An Output as a person reads it. A Step with declared fields hands on JSON, shown as each field's name and value, with
 * the line breaks inside a value kept. Anything else is shown as it is. The fields named in `handedOn` are marked.
 */
export function readableOutput(output: string, hasFields: boolean, handedOn: string[] = []): string {
  if (!hasFields) return output;
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return output;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return output;
  return Object.entries(value)
    .map(([field, v]) => {
      const name = handedOn.includes(field) ? `${field} (handed on)` : field;
      const text = typeof v === "string" ? v : typeof v === "boolean" ? (v ? "yes" : "no") : JSON.stringify(v, null, 2);
      return text.includes("\n") ? `${name}:\n${text}` : `${name}: ${text}`;
    })
    .join("\n\n");
}

/** Two decimals, or four for an amount that would otherwise round away to nothing. */
const amount = (n: number) => n.toFixed(n < 0.01 ? 4 : 2);

/**
 * What something cost, per unit: money charged, a subscription's estimate, and AI credits. Units that are zero are left
 * out, and none is converted or added to another. A record from before a unit existed doesn't have it.
 */
export function cost({ costUsd = 0, estimatedCostUsd = 0, credits = 0 }: Partial<Measure>): string {
  const parts = [
    costUsd > 0 && `$${amount(costUsd)}`,
    estimatedCostUsd > 0 && `~$${amount(estimatedCostUsd)} est.`,
    credits > 0 &&
      `${credits < 0.01 ? amount(credits) : Number(credits.toFixed(2))} ${credits === 1 ? "credit" : "credits"}`,
  ].filter(Boolean);
  return parts.join(" · ") || "-";
}
export const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
export const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** A length of time in the units a person would say it in. */
export function duration(ms: number): string {
  const s = ms / 1000;
  if (s < 10) return `${Number(s.toFixed(1))} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const total = Math.round(s);
  if (total < 3600) return `${Math.floor(total / 60)} min ${total % 60} s`;
  return `${Math.floor(total / 3600)} h ${Math.floor((total % 3600) / 60)} min`;
}

const COMPACT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
/** A count at a glance: 12345 is 12.3k. */
export const compact = (n: number) => COMPACT.format(n < 1000 ? Math.round(n) : n).replace("K", "k");

/** A size in the units a person would say it in. */
export function fileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const [value, unit] = bytes < 1e6 ? [bytes / 1e3, "kB"] : bytes < 1e9 ? [bytes / 1e6, "MB"] : [bytes / 1e9, "GB"];
  return `${Number(value.toFixed(1))} ${unit}`;
}

/** Names in a sentence: the first ten of them, and how many more there are. */
export const listed = (names: string[]) =>
  names.length <= 10 ? names.join(", ") : `${names.slice(0, 10).join(", ")} and ${names.length - 10} more`;

const WHEN = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** When a Run started, as short as a list needs. */
export const when = (iso: string) => WHEN.format(new Date(iso));

/** What a Step ran on: "fast — Copilot · gpt-5-mini". A name made from the Provider and model is not said twice. */
export function modelLabel({ profile, provider, model }: ResolvedModel): string {
  const resolved = `${PROVIDER_LABELS[provider]} · ${model}`;
  return profile === resolved ? resolved : `${profile} — ${resolved}`;
}
