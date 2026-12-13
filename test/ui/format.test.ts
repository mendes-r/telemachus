import { describe, expect, it } from "vitest";
import { cost, modelLabel } from "../../src/ui/format.js";

describe("cost per unit", () => {
  it("shows a single unit alone", () => {
    expect(cost({ costUsd: 0.42, estimatedCostUsd: 0, credits: 0 })).toBe("$0.42");
    expect(cost({ costUsd: 0, estimatedCostUsd: 1.1, credits: 0 })).toBe("~$1.10 est.");
    expect(cost({ costUsd: 0, estimatedCostUsd: 0, credits: 37 })).toBe("37 credits");
  });

  it("lists mixed units side by side, never added", () => {
    expect(cost({ costUsd: 0.42, estimatedCostUsd: 1.1, credits: 37 })).toBe("$0.42 · ~$1.10 est. · 37 credits");
  });

  it("keeps small amounts and fractions of a credit visible", () => {
    expect(cost({ costUsd: 0.0021, estimatedCostUsd: 0, credits: 1 })).toBe("$0.0021 · 1 credit");
    expect(cost({ costUsd: 0, estimatedCostUsd: 0, credits: 12.3456 })).toBe("12.35 credits");
    expect(cost({ costUsd: 0, estimatedCostUsd: 0, credits: 0.001 })).toBe("0.0010 credits");
  });

  it("shows a dash when every unit is zero", () => {
    expect(cost({ costUsd: 0, estimatedCostUsd: 0, credits: 0 })).toBe("-");
  });

  it("reads a record from before the other units existed as USD only", () => {
    expect(cost({ costUsd: 0.42 })).toBe("$0.42");
  });
});

describe("what a Step ran on", () => {
  it("names the Model Profile, then the Provider and model it stood for", () => {
    expect(modelLabel({ profile: "fast", provider: "copilot", model: "gpt-5-mini" })).toBe(
      "fast — Copilot · gpt-5-mini",
    );
  });

  it("says it once for a Model Profile named after its Provider and model", () => {
    expect(modelLabel({ profile: "Ollama · llama3", provider: "ollama", model: "llama3" })).toBe("Ollama · llama3");
  });
});
