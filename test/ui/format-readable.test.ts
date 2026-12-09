import { describe, expect, it } from "vitest";
import { errorMessage } from "../../src/ui/api.js";
import { compact, duration, readableOutput, when } from "../../src/ui/format.js";

describe("figures as the Performance band shows them", () => {
  it.each([
    [0, "0 s"],
    [420, "0.4 s"],
    [12_340, "12 s"],
    [125_000, "2 min 5 s"],
    [3_720_000, "1 h 2 min"],
  ])("reads %i ms as %s", (ms, text) => expect(duration(ms)).toBe(text));

  it.each([
    [0, "0"],
    [950, "950"],
    [12_345, "12.3k"],
    [2_000_000, "2M"],
    [33.3333, "33"],
  ])("shortens %d to %s", (n, text) => expect(compact(n)).toBe(text));

  it("gives a start time without the year or the seconds", () => {
    // The order and the month's name follow the browser's language.
    expect(when("2026-03-05T14:07:09")).toMatch(/5.*(14|2):07/);
    expect(when("2026-03-05T14:07:09")).not.toMatch(/2026|:09/);
  });
});

describe("an Output as the Operator reads it", () => {
  const output = JSON.stringify({ verdict: "pass", done: true, draft: "# Notes\n- one" });

  it("shows declared fields by name, keeping line breaks", () =>
    expect(readableOutput(output, true)).toBe("verdict: pass\n\ndone: yes\n\ndraft:\n# Notes\n- one"));

  it("leaves free text, and anything that isn't a set of fields, as it is", () => {
    expect(readableOutput(output, false)).toBe(output);
    expect(readableOutput("Draft v1", true)).toBe("Draft v1");
    expect(readableOutput("[1]", true)).toBe("[1]");
  });
});

it("says the server can't be reached rather than showing the browser's TypeError", () => {
  expect(errorMessage(new TypeError("Failed to fetch"))).toMatch(/^Can't reach Telemachus/);
});
