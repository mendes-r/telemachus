import { describe, expect, it } from "vitest";
import { settingsDoc, settingsForm } from "../../src/ui/benchmark-settings-form.js";

describe("the Benchmark settings form", () => {
  it("shows one host and one variable per line, and gives the lists back", () => {
    const stored = { allowedHosts: ["registry.npmjs.org", "localhost:3000"], allowedEnv: ["CI"], timeLimitMinutes: 5 };
    const form = settingsForm(stored);
    expect(form).toEqual({
      allowedHosts: "registry.npmjs.org\nlocalhost:3000",
      allowedEnv: "CI",
      timeLimitMinutes: "5",
    });
    expect(settingsDoc(form)).toEqual(stored);
  });

  it("takes lines, spaces and commas as between entries, and an empty time limit as the default", () => {
    const form = { allowedHosts: " a.example,\n\n b.example \n", allowedEnv: "", timeLimitMinutes: "" };
    expect(settingsDoc(form)).toEqual({ allowedHosts: ["a.example", "b.example"], allowedEnv: [] });
  });

  it("shows the default time limit as empty", () => {
    const form = settingsForm({ allowedHosts: [], allowedEnv: [], timeLimitMinutes: 60 });
    expect(form.timeLimitMinutes).toBe("");
  });
});
