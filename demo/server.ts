// Demo entry: a copy of demo/workspace as a throwaway git repo, the built UI, and a rule-based
// stand-in model, so the demo needs no API keys and behaves the same every time.
import { AIMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ChatResult } from "@langchain/core/outputs";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { openEngine } from "../src/engine/index.js";
import { createApp } from "../src/server/app.js";

const text = (m: BaseMessage) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));
const field = (messages: BaseMessage[], key: string) =>
  messages
    .map(text)
    .join("\n")
    .match(new RegExp(`^${key}: (.*)$`, "m"))?.[1] ?? "";

class DemoModel extends BaseChatModel {
  tools: { name: string }[] = [];
  _llmType() {
    return "demo";
  }
  bindTools(tools: { name: string }[]) {
    const copy = Object.create(this) as this;
    copy.tools = tools;
    return copy;
  }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    const msg = this.reply(messages);
    return { generations: [{ message: msg, text: text(msg) }] };
  }
  private reply(messages: BaseMessage[]): AIMessage {
    const all = messages.map(text).join("\n");
    const call = (name: string, args: object) =>
      new AIMessage({ content: "", tool_calls: [{ name, args, id: `${name}-${messages.length}` }] });
    if (all.includes("PUBLISH release notes") || all.includes("PUBLISH the approved")) {
      if (messages.some((m) => m instanceof ToolMessage)) return new AIMessage("Wrote RELEASE_NOTES.md.");
      const draft = all.match(/Output of Step "draft":\n([\s\S]*)$/)?.[1] ?? "(no draft)";
      return call("write_file", { path: "RELEASE_NOTES.md", content: draft.trim() + "\n" });
    }
    if (all.includes("REVIEW the draft")) {
      const ok = /## Breaking changes/.test(all.slice(all.indexOf('Output of Step "draft"')));
      return call(
        "extract",
        ok
          ? { verdict: "pass", feedback: "Follows the house style.", next: "publish" }
          : {
              verdict: "revise",
              feedback: 'Missing the required "## Breaking changes" section. Add it, even if it is "None".',
              next: "draft",
            },
      );
    }
    // draft
    const version = field(messages, "version") || "x.y.z";
    const lines = field(messages, "changes")
      .split(/;|\\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const revised = all.includes('Output of Step "review"');
    const breaking = lines.filter((l) => /break|remove/i.test(l));
    const rest = lines.filter((l) => !breaking.includes(l));
    return new AIMessage(
      [
        `# Acme CLI ${version}`,
        "## Highlights",
        ...rest.map((l) => `- ${l}`),
        ...(revised
          ? [
              "## Breaking changes",
              ...(breaking.length ? breaking.map((l) => `- ${l}`) : ["- None"]),
              "## Fixes",
              "- See Highlights.",
            ]
          : []),
      ].join("\n"),
    );
  }
}

const dir = mkdtempSync(join(tmpdir(), "telemachus-demo-"));
cpSync(join(process.cwd(), "demo", "workspace"), dir, { recursive: true });
const git = (...a: string[]) =>
  execFileSync("git", ["-c", "user.name=demo", "-c", "user.email=demo@example.com", ...a], { cwd: dir, stdio: "pipe" });
git("init", "-b", "main");
git("add", "-A");
git("commit", "-m", "demo workspace");

const engine = await openEngine({
  workspaceDir: dir,
  env: { ANTHROPIC_API_KEY: "demo" },
  chatModelFactory: () => new DemoModel({}),
});
const app = createApp(engine);
const root = join(process.cwd(), "dist", "ui");
app.use("/*", serveStatic({ root: "dist/ui" }));
app.get("*", (c) => c.html(readFileSync(join(root, "index.html"), "utf8")));

const port = Number(process.env.PORT ?? 4300);
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, () => {
  console.log(`\nTelemachus demo: http://localhost:${port}\nWorkspace (temporary copy): ${dir}\nCtrl+C to stop.\n`);
});
const stop = () => server.close(() => (rmSync(dir, { recursive: true, force: true }), process.exit(0)));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
