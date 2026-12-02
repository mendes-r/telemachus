import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/cli.ts", "src/engine/index.ts"],
  format: ["esm"],
  clean: false,
  target: "node22",
});
