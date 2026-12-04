// PROTOTYPE: rule-based stand-in for the LLM in the demo. Same inputs, same behaviour, no API keys.
import { AIMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ChatResult } from "@langchain/core/outputs";

const text = (m: BaseMessage) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));
const field = (messages: BaseMessage[], key: string) =>
  messages
    .map(text)
    .join("\n")
    .match(new RegExp(`^${key}: (.*)$`, "m"))?.[1] ?? "";
const bullets = (s: string) => s.split("\n").filter((l) => l.startsWith("- "));

export class DemoModel extends BaseChatModel {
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
    const toolResult = messages.findLast((m) => m instanceof ToolMessage);
    // The latest Output of an earlier Step that this Step was given.
    const output = (step: string) =>
      all.split(`Output of Step "${step}":\n`).slice(1).at(-1)?.split('Output of Step "')[0] ?? "";
    const version = field(messages, "version") || "x.y.z";

    if (all.includes("GATHER the changes")) {
      if (!toolResult) {
        const root = all.match(/Workspace root \((.*?)\)/)?.[1] ?? ".";
        return call("filesystem__read_text_file", { path: `${root}/CHANGELOG.md` });
      }
      const unreleased = text(toolResult).split("## Unreleased")[1]?.split("\n## ")[0] ?? "";
      const extra = field(messages, "changes")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => `- ${s}`);
      // Only the first Step receives Run Inputs, so the version travels on in its Output.
      return new AIMessage([`version: ${version}`, ...bullets(unreleased), ...extra].join("\n"));
    }
    if (all.includes("RECORD this release")) {
      if (toolResult) return new AIMessage(`Recorded Acme CLI ${version} in the knowledge graph.`);
      const observations = bullets(output("gather")).map((l) => l.slice(2));
      return call("memory__create_entities", {
        entities: [{ name: `Acme CLI ${version}`, entityType: "release", observations }],
      });
    }
    if (all.includes("PUBLISH the approved")) {
      if (toolResult) return new AIMessage("Wrote RELEASE_NOTES.md.");
      return call("write_file", { path: "RELEASE_NOTES.md", content: output("draft").trim() + "\n" });
    }
    if (all.includes("REVIEW the draft")) {
      if (!toolResult) {
        const draft = output("draft").trim();
        return call("run_script", { skill: "release-style", script: "check-sections.sh", args: [draft] });
      }
      const result = text(toolResult);
      const ok = /Exit code: 0$/.test(result);
      const missing = [...result.matchAll(/^MISSING {2}(.*)$/gm)].map((m) => `"${m[1]}"`).join(", ");
      return call(
        "extract",
        ok
          ? { verdict: "pass", feedback: "Follows the house style.", next: "remember" }
          : { verdict: "revise", feedback: `Missing required sections: ${missing}. Add them.`, next: "draft" },
      );
    }
    // draft
    const lines = bullets(output("gather"));
    const revised = all.includes('Output of Step "review"');
    const breaking = lines.filter((l) => /break|remove/i.test(l));
    const rest = lines.filter((l) => !breaking.includes(l));
    return new AIMessage(
      [
        `# Acme CLI ${version}`,
        "## Highlights",
        ...rest,
        ...(revised
          ? ["## Breaking changes", ...(breaking.length ? breaking : ["- None"]), "## Fixes", "- See Highlights."]
          : []),
      ].join("\n"),
    );
  }
}
