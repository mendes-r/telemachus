import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "../../src/ui/styles.css"), "utf8");

/** The custom properties a mode's block sets. */
function palette(mode: string): Record<string, string> {
  const block = css.match(new RegExp(`:root\\[data-mode="${mode}"\\]\\s*\\{([^}]*)\\}`))?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!]));
}

const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("Benchmark mode's palette", () => {
  const p = palette("benchmark");

  it("is GitHub dark dimmed with a purple accent", () => {
    expect(p["--work-area"]).toBe("#22272e");
    const accent = p["--accent"]!;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16));
    expect(b).toBeGreaterThan(g!);
    expect(r).toBeGreaterThan(g!);
  });

  it("passes WCAG AA: 4.5 for text, 3 for lines", () => {
    const text: [string, string][] = [];
    for (const ground of ["--work-area", "--frame", "--frame-muted", "--surface"]) {
      for (const ink of ["--text", "--text-secondary", "--accent"]) text.push([ink, ground]);
    }
    for (const status of ["not-started", "running", "waiting", "succeeded", "failed"]) {
      text.push([`--status-${status}`, "--work-area"], [`--status-${status}`, "--frame"]);
    }
    text.push(["--on-frame", "--frame"], ["--on-primary", "--primary-fill"]);
    for (const [ink, ground] of text) {
      expect(p[ink], ink).toBeDefined();
      expect(contrast(p[ink]!, p[ground]!), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const line of ["--border", "--line"]) {
      expect(contrast(p[line]!, p["--work-area"]!), line).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(p["--primary-fill"]!, p["--work-area"]!), "primary fill").toBeGreaterThanOrEqual(3);
  });
});
