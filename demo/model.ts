// PROTOTYPE: rule-based stand-in for the LLM in the demo. Same inputs, same behaviour, no API keys.
import { AIMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { ChatResult } from "@langchain/core/outputs";
import { GUIDE_OPENING } from "../src/engine/guide.js";

const text = (m: BaseMessage) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));
const field = (messages: BaseMessage[], key: string) =>
  messages
    .map(text)
    .join("\n")
    .match(new RegExp(`^${key}: (.*)$`, "m"))?.[1] ?? "";
const bullets = (s: string) => s.split("\n").filter((l) => l.startsWith("- "));

const pace = (messages: BaseMessage[]) => {
  const all = messages.map(text).join("\n");
  if (all.includes("GATHER the changes")) return 2500;
  if (all.includes("REVIEW the draft")) return 3000;
  if (all.includes("DRAFT release notes")) return all.includes('Output of Step "review"') ? 4000 : 7000;
  return 1500;
};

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
    // PROTOTYPE: a pace at which the timeline can be watched.
    if (process.env.TELEMACHUS_PROTOTYPE_TIMES) await new Promise((done) => setTimeout(done, pace(messages)));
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
    // The approved notes, as the review Step's Output carries them.
    const approved = () =>
      (JSON.parse(output("review").match(/^\{[\s\S]*?^\}/m)?.[0] ?? "{}") as { draft?: string }).draft;

    // Before the Step rules: the Guide's know-how and the Designer's question may use their words.
    if (text(messages[0]).startsWith(GUIDE_OPENING))
      return new AIMessage(
        "This is the demo's stand-in model, a set of rules rather than a real model, so it can't really answer. Run Telemachus on your own Workspace and pick a real model for the Guide.",
      );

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
      const notes = output("publish");
      const released = notes.match(/^# Acme CLI (.*)$/m)?.[1] ?? version;
      if (toolResult) return new AIMessage(`Recorded Acme CLI ${released} in the knowledge graph.`);
      const observations = bullets(notes)
        .map((l) => l.slice(2))
        .filter((l) => l !== "None" && l !== "See Highlights.");
      return call("memory__create_entities", {
        entities: [{ name: `Acme CLI ${released}`, entityType: "release", observations }],
      });
    }
    if (all.includes("PUBLISH the approved")) {
      const notes = `${approved()?.trim() ?? ""}\n`;
      if (toolResult) return new AIMessage(notes);
      return call("write_file", { path: "RELEASE_NOTES.md", content: notes });
    }
    if (all.includes("REVIEW the draft")) {
      const draft = output("draft").trim();
      const ok = /## Breaking changes/.test(draft);
      return call(
        "extract",
        ok
          ? { verdict: "pass", feedback: "Follows the house style.", draft }
          : {
              verdict: "revise",
              feedback: 'Missing the required "## Breaking changes" section. Add it, even if it is "None".',
              draft,
            },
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
