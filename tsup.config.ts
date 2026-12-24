import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/cli.ts", "src/engine/index.ts"],
  format: ["esm"],
  clean: true, // Vite rebuilds dist/ui after this, and stale chunks would otherwise ship in the package
  // Files the engine reads at run time, copied beside the built code: the Guide's know-how, a
  // Retrospective's instructions and the Workflow Templates.
  publicDir: "src/engine/shipped",
  target: "node22",
  // Optional dependencies: loaded on first use if installed, never bundled.
  external: ["@anthropic-ai/claude-agent-sdk", "@github/copilot-sdk"],
});
