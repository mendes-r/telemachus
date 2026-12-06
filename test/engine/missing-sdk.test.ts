import { describe, expect, it } from "vitest";
import { claudeCodeHost } from "../../src/engine/claude-code-host.js";
import { createCopilotHost } from "../../src/engine/copilot-host.js";

// The SDKs are optional dependencies: without them a Provider reports a problem instead of crashing.
const notInstalled = () =>
  Promise.reject(Object.assign(new Error("Cannot find package"), { code: "ERR_MODULE_NOT_FOUND" }));

describe("a Provider whose SDK is not installed", () => {
  it("claude-code says how to install it, and lists no models", async () => {
    const host = claudeCodeHost({ importSdk: notInstalled });
    expect((await host.status!()).problem).toBe(
      "The Claude Agent SDK is not installed. Run `npm install @anthropic-ai/claude-agent-sdk` to use claude-code.",
    );
    expect((await host.status!()).models).toEqual([]);
  });

  it("copilot says how to install it", async () => {
    const host = createCopilotHost({
      importSdk: notInstalled,
      baseDirectory: "/nonexistent",
      ghToken: async () => "gho_x",
    });
    expect((await host.status!()).problem).toBe(
      "The Copilot SDK is not installed. Run `npm install @github/copilot-sdk` to use copilot.",
    );
  });

  it("still fails loudly when the SDK is installed but broken", async () => {
    const broken = () => Promise.reject(new Error("syntax error in the SDK"));
    expect((await claudeCodeHost({ importSdk: broken }).status!()).problem).toContain("syntax error in the SDK");
  });
});
