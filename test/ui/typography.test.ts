import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "../../src/ui/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const values = (property: string) =>
  [...css.matchAll(new RegExp(`(?<![\\w-])${property}:\\s*([^;}]+)`, "g"))].map((m) => m[1]!.trim());

describe("the type scale", () => {
  it("sizes text by role, never by a value of its own", () => {
    const sizes = values("font-size");
    expect(sizes.length).toBeGreaterThan(0);
    expect(sizes.filter((v) => !/^var\(--text-(meta|small|body|title|heading|figure)\)$/.test(v))).toEqual([]);
  });

  it("uses three weights", () => {
    expect(values("font-weight").filter((v) => !["400", "600", "700"].includes(v))).toEqual([]);
  });

  it("gives the elements a browser sizes or weighs relatively a place on the scale", () => {
    const base = (selector: string) =>
      [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter((m) => m[1]!.split(",").some((s) => s.trim() === selector))
        .map((m) => m[2]!)
        .join("");
    expect(base("small")).toContain("font-size: var(--text-small)");
    expect(base("strong")).toContain("font-weight: 700");
    expect(base("pre")).toContain("font-family: var(--font-mono)");
  });
});
