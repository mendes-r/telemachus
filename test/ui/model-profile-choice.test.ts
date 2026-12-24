import { describe, expect, it } from "vitest";
import { GUIDE_CHOICE, readChoice, RETROSPECTIVE_CHOICE, writeChoice } from "../../src/ui/model-profile-choice.js";

describe("the Model Profile this browser picked", () => {
  it("is known once it has picked one, for the Guide and for Retrospectives apart", () => {
    const items = new Map<string, string>();
    const storage = {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
    };
    expect(readChoice(GUIDE_CHOICE, storage)).toBe("");
    writeChoice(GUIDE_CHOICE, "fast", storage);
    expect(readChoice(GUIDE_CHOICE, storage)).toBe("fast");
    expect(readChoice(RETROSPECTIVE_CHOICE, storage)).toBe("");
  });

  it("is none when what the browser holds can't be read, such as a Provider and model kept before", () => {
    for (const held of ["not json", "null", "1", '{"provider":"ollama","name":"m"}'])
      expect(readChoice(GUIDE_CHOICE, { getItem: () => held })).toBe("");
    const blocked = () => {
      throw new Error("storage is blocked");
    };
    expect(readChoice(GUIDE_CHOICE, { getItem: blocked })).toBe("");
    expect(() => writeChoice(GUIDE_CHOICE, "fast", { setItem: blocked })).not.toThrow();
  });
});
