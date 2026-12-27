/** A Workflow of `transitions` such as "a b" or "a c [x, y]", whose Steps are named in order. `extra` adds to a Step. */
export function flow(steps: string, transitions: string[], extra: Record<string, string> = {}, bounds: string[] = []) {
  const step = (id: string) =>
    `  - { id: ${id}, instruction: Do ${id}., model: { name: m-${id} }${extra[id] ? `, ${extra[id]}` : ""} }`;
  const transition = (t: string) => {
    const [, from, to, when] = /^(\S+) (\S+)(?: (\[.*\]))?$/.exec(t)!;
    return `  - { from: ${from}, to: ${to}${when ? `, when: ${when}` : ""} }`;
  };
  return [
    "name: W",
    "steps:",
    ...steps.split(" ").map(step),
    ...(transitions.length ? ["transitions:", ...transitions.map(transition)] : []),
    ...(bounds.length ? ["contextBounds:", ...bounds.map((b, i) => `  - { id: g${i + 1}, steps: [${b}] }`)] : []),
  ].join("\n");
}

/** What to add to a Step so that its Output Field `pick` decides; `more` are other fields, after a comma. */
export const decides = (type: string, options: string[], more = "") =>
  `output: { fields: [{ name: pick, type: ${type}, options: [${options.join(", ")}] }${more}] }, decidedBy: pick`;
