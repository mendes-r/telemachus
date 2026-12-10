import { describe, expect, it } from "vitest";
import type { ModelProfileInfo, ProviderInfo } from "../../src/engine/index.js";
import { newStepProfile, replacedProfiles, unsavedProfiles } from "../../src/ui/model-profile-options.js";
import { valueNote } from "../../src/ui/settings/value-note.js";

const provider = (kind: ProviderInfo["kind"]) => ({ kind }) as ProviderInfo;
const api = provider("api");
const subscription = provider("subscription");

describe("what the settings view says about a value a Provider reads", () => {
  it("says where it was found", () => {
    const found = (source: "shell" | "machine" | "workspace") =>
      valueNote(api, { name: "OPENAI_API_KEY", secret: true, source });
    expect(found("shell")).toBe("Found in the shell.");
    expect(found("machine")).toBe("Found in this machine's Connections.");
    expect(found("workspace")).toBe("Found in the Workspace's .env file.");
  });

  it("asks for an API Provider's key that was not found", () => {
    expect(valueNote(api, { name: "OPENAI_API_KEY", secret: true })).toBe(
      "Not found. Set it in the shell or the Workspace's .env file.",
    );
  });

  it("does not call a subscription's token missing, since the sign-in works without it", () => {
    expect(valueNote(subscription, { name: "COPILOT_GITHUB_TOKEN", secret: true })).toBe(
      "Not set. Optional: your sign-in is used without it.",
    );
  });

  it("only says a Connection value is not set", () => {
    expect(valueNote(subscription, { name: "GH_HOST", secret: false })).toBe("Not set.");
  });
});

const profile = (name: string, more: Partial<ModelProfileInfo> = {}) =>
  ({ name, default: false, saved: true, ...more }) as ModelProfileInfo;

describe("the Model Profiles saving a draft would create", () => {
  const profiles = [profile("fast"), profile("OpenAI · m", { saved: false }), profile("other", { saved: false })];

  it("are the unsaved ones its Steps name, each once", () => {
    const steps = [{ model: "fast" }, { model: "openai · m" }, { model: "OpenAI · m" }];
    expect(unsavedProfiles(steps, profiles)).toEqual(["OpenAI · m"]);
  });
});

describe("the Model Profile a new Step gets", () => {
  it("is the Workspace default", () => {
    expect(newStepProfile([profile("a"), profile("b", { default: true })])).toBe("b");
  });

  it("is none when there are no Model Profiles, so one has to be made first", () => {
    expect(newStepProfile([])).toBeNull();
  });

  it("is left blank while they are still loading", () => {
    expect(newStepProfile(undefined)).toBe("");
  });
});

describe("the names a change to the Model Profiles replaces", () => {
  const generated = profile("OpenAI · m", { saved: false, provider: "openai", model: "m" });
  const other = profile("other", { provider: "anthropic", model: "m" });

  it("gives a generated one's Steps to the Model Profile added for the same Provider and model", () => {
    const added = profile("fast", { provider: "openai", model: "m" });
    expect(replacedProfiles([other, generated], [other, added])).toEqual([["OpenAI · m", "fast"]]);
  });

  it("gives them to one pointed at its Provider and model", () => {
    const repointed = { ...other, provider: "openai" as const };
    expect(replacedProfiles([other, generated], [repointed])).toEqual([["OpenAI · m", "other"]]);
  });

  it("leaves a generated one that is still there, and a saved one that was deleted", () => {
    expect(replacedProfiles([other, generated], [generated])).toEqual([]);
  });
});
