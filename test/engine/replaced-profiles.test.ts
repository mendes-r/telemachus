import { describe, expect, it } from "vitest";
import { replacedProfiles, type ModelProfile } from "../../src/engine/model-profile.js";

describe("the names a change to the Model Profiles replaces", () => {
  const generated: ModelProfile & { saved: boolean } = {
    name: "OpenAI · m",
    provider: "openai",
    model: "m",
    saved: false,
  };
  const other: ModelProfile & { saved: boolean } = { name: "other", provider: "anthropic", model: "m", saved: true };

  it("gives a generated one's Steps to the Model Profile added for the same Provider and model", () => {
    const added: ModelProfile = { name: "fast", provider: "openai", model: "m" };
    expect(replacedProfiles([other, generated], [other, added])).toEqual([["OpenAI · m", "fast"]]);
  });

  it("gives them to one pointed at its Provider and model", () => {
    const repointed: ModelProfile = { ...other, provider: "openai" };
    expect(replacedProfiles([other, generated], [repointed])).toEqual([["OpenAI · m", "other"]]);
  });

  it("leaves a generated one that is still there, and a saved one that was deleted", () => {
    expect(replacedProfiles([other, generated], [generated])).toEqual([]);
  });
});
