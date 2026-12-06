import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/cli.ts", "src/engine/index.ts"],
  format: ["esm"],
  clean: false,
  target: "node22",
  // Optional dependencies: loaded on first use if installed, never bundled.
  external: ["@anthropic-ai/claude-agent-sdk", "@github/copilot-sdk"],
});
