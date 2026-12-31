/** Names in a sentence, and text that may be too long for a model to be given whole: its start, a part of it, or a page of lines. Pure. */

/** The most characters of a record or a file one answer of a tool gives, but for the line that says how to go on. */
export const MAX_PART = 20_000;
const DEFAULT_PART = 8_000;

export const number = (n: number) => n.toLocaleString("en-US");
export const characters = (text: string) => `${number(text.length)} ${text.length === 1 ? "character" : "characters"}`;

/** The start of a text, with how long the whole is when that is not all of it. */
export const shortened = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most)}… [the first ${number(most)} of ${characters(text)}]` : text;

/** All of a few names in a sentence: "a", "a and b", "a, b and c". */
export const joined = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** A number a model gave, made whole and kept within bounds. */
export const whole = (n: number | undefined, fallback: number, least: number, most: number) =>
  n === undefined || !Number.isFinite(n) ? fallback : Math.min(most, Math.max(least, Math.floor(n)));

/** A part of a text, with where it lies in the whole and where the next part starts. */
export function partOf(text: string, what: string, { offset, limit }: { offset?: number; limit?: number }): string {
  const from = whole(offset, 0, 0, text.length);
  const to = Math.min(text.length, from + whole(limit, DEFAULT_PART, 1, MAX_PART));
  const more = to < text.length ? ` Go on with offset ${to}.` : "";
  return `${what}, characters ${from} to ${to} of ${text.length}.${more}\n\n${text.slice(from, to)}`;
}

/** The lines of one answer: no more of them than `most`, and no more text than `MAX_PART`. */
export class Page {
  readonly lines: string[] = [];
  private size = 0;

  constructor(private readonly most: number) {}

  /** Adds a line. False when there is no room for it: it belongs on the next page. An empty page takes any line. */
  add(line: string): boolean {
    const size = this.size + line.length + 1;
    if (this.lines.length > 0 && (this.lines.length >= this.most || size > MAX_PART)) return false;
    this.lines.push(line);
    this.size = size;
    return true;
  }
}
