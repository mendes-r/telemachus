/**
 * Text a model wrote that is really data. A Step that declares Output Fields hands on JSON, and a model often writes
 * the same JSON in its reply: shown as it is, every line break in it reads as `\n`.
 */

/** A set of named values, or a list of them. */
export type Structured = Record<string, unknown> | unknown[];

/** The text inside a code fence that is all there is, as models wrap JSON. */
const unfenced = (text: string) => /^```[\w-]*\n([\s\S]*?)\n?```$/.exec(text.trim())?.[1] ?? text.trim();

/** The data a text holds, when it is nothing else. A bare value, such as `42` or `[1]`, is read as the text it is. */
export function structured(text: string): Structured | undefined {
  const bare = unfenced(text);
  if (!/^[[{]/.test(bare)) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(bare);
  } catch {
    return undefined;
  }
  const isSet = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  return isSet(value) || (Array.isArray(value) && value.length > 0 && value.every(isSet))
    ? (value as Structured)
    : undefined;
}

/** Whether a text still being written is the start of a set of fields, which can't be read until it is whole. */
export const startsStructured = (text: string) => /^\s*(```(json)?\s*)?(\{\s*("|$)|\[\s*\{)/.test(text);

/** Whether two texts hold the same data, however each is laid out. */
export function sameData(a: string, b: string): boolean {
  const [x, y] = [structured(a), structured(b)];
  return !!x && !!y && canonical(x) === canonical(y);
}

/** JSON with every object's names in order, so that only what it holds is compared. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

/** Whether a field's text uses Markdown. A plain line is left alone: `src/__tests__/a.ts` is a path, not bold. */
export const isMarkdown = (text: string) => /\n|\*\*|`|\]\(/.test(text);
