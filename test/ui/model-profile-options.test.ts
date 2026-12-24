import { describe, expect, it } from "vitest";
import type { ModelProfileInfo } from "../../src/engine/index.js";
import { pickedOrFirstUsable, profileOptions, profileWarning } from "../../src/ui/model-profile-options.js";

const profile = (name: string, more: Partial<ModelProfileInfo> = {}): ModelProfileInfo => ({
  name,
  provider: "copilot",
  model: "gpt-5-mini",
  default: false,
  saved: true,
  usable: true,
  usedBy: [],
  ...more,
});
const signedOut = profile("deep", { provider: "claude-code", model: "opus", usable: false, problem: "Sign in." });
const profiles = [signedOut, profile("fast")];

describe("profileOptions", () => {
  it("shows each Model Profile's name, Provider and model, and marks one that can't be used", () => {
    expect(profileOptions(profiles, "fast", { usableOnly: false })).toEqual([
      { value: "deep", label: "⚠ deep — Claude Code · opus (can't be used)", disabled: false },
      { value: "fast", label: "fast — Copilot · gpt-5-mini", disabled: false },
    ]);
  });

  it("greys out one that can't be used where only usable ones may be picked", () => {
    expect(profileOptions(profiles, "fast", { usableOnly: true }).map((o) => o.disabled)).toEqual([true, false]);
  });

  it("keeps a name nothing defines on show, so it is not silently replaced", () => {
    expect(profileOptions(profiles, "gone", { usableOnly: false })[0]).toEqual({
      value: "gone",
      label: "⚠ gone (not defined)",
      disabled: true,
    });
  });

  it("asks for one when none is named yet", () => {
    expect(profileOptions(profiles, "", { usableOnly: false })[0]).toEqual({
      value: "",
      label: "Pick a Model Profile",
      disabled: true,
    });
  });
});

describe("profileWarning", () => {
  it("is the reason the named Model Profile can't be used", () => {
    expect(profileWarning(profiles, "Deep")).toBe("Sign in.");
    expect(profileWarning(profiles, "fast")).toBeUndefined();
    expect(profileWarning(profiles, "gone")).toBeUndefined();
  });
});

describe("pickedOrFirstUsable", () => {
  it("is the one this browser picked, while it can be used", () => {
    expect(pickedOrFirstUsable([profile("fast"), profile("other")], "Other")).toBe("other");
  });

  it("is otherwise the first usable one", () => {
    expect(pickedOrFirstUsable(profiles, "")).toBe("fast");
    expect(pickedOrFirstUsable(profiles, "deep")).toBe("fast");
    expect(pickedOrFirstUsable(profiles, "gone")).toBe("fast");
  });

  it("is none when no Model Profile can be used", () => {
    expect(pickedOrFirstUsable([signedOut], "deep")).toBe("");
    expect(pickedOrFirstUsable([], "")).toBe("");
  });
});
