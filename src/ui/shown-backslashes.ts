/**
 * Markdown in which a backslash is always shown. In a model's text it is mostly part of a path or a pattern, as in
 * `C:\_build` or `\.ts$`. The character after it stays literal, as ever. Code and the addresses of links are not
 * touched, and a backslash that ends a line still breaks it.
 */

type State = (code: number | null) => State | undefined;
interface Effects {
  enter(type: "data"): void;
  exit(type: "data"): void;
  consume(code: number | null): void;
}

const BACKSLASH = 92;
const isPunctuation = (code: number | null) => code !== null && /^[!-/:-@[-`{-~]$/.test(String.fromCharCode(code));

/** Reads the two as plain text, where Markdown would read an escape and drop the backslash. */
const shownBackslash = {
  name: "shownBackslash",
  tokenize(effects: Effects, ok: State, nok: State): State {
    return (backslash) => {
      effects.enter("data");
      effects.consume(backslash);
      return (code) => {
        if (!isPunctuation(code)) return nok(code);
        effects.consume(code);
        effects.exit("data");
        return ok;
      };
    };
  },
};

/** A remark plugin: its syntax is tried before Markdown's own, and only in running text. */
export function shownBackslashes(this: { data(): object }) {
  const data = this.data() as { micromarkExtensions?: object[] };
  (data.micromarkExtensions ??= []).push({ text: { [BACKSLASH]: shownBackslash } });
}
