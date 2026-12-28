// PROTOTYPE: rule-based stand-in for the LLM in the demo. Same inputs, same behaviour, no API keys.
import { setTimeout } from "node:timers/promises";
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
/** The changes that release notes list. */
const changes = (notes: string) =>
  bullets(notes)
    .map((l) => l.slice(2))
    .filter((l) => l !== "None" && l !== "See Highlights.");

export class DemoModel extends BaseChatModel {
  tools: { name: string }[] = [];
  private readonly delayMs: number;
  /** `delayMs` is how long each answer takes, so that Steps that run at the same time can be seen to. */
  constructor({ delayMs = 0 }: { delayMs?: number } = {}) {
    super({});
    this.delayMs = delayMs;
  }
  _llmType() {
    return "demo";
  }
  bindTools(tools: { name: string }[]) {
    const copy = Object.create(this) as this;
    copy.tools = tools;
    return copy;
  }
  async _generate(messages: BaseMessage[], options?: this["ParsedCallOptions"]): Promise<ChatResult> {
    if (this.delayMs > 0) await setTimeout(this.delayMs, undefined, { signal: options?.signal });
    const msg = this.reply(messages);
    return { generations: [{ message: msg, text: text(msg) }] };
  }
  private reply(messages: BaseMessage[]): AIMessage {
    const all = messages.map(text).join("\n");
    const call = (name: string, args: object) =>
      new AIMessage({ content: "", tool_calls: [{ name, args, id: `${name}-${messages.length}` }] });
    const toolResult = messages.findLast((m) => m instanceof ToolMessage);
    // The latest Output of an earlier Step that this Step was given. It ends with its message at the latest: with a Kept
    // Context, this Step's own earlier drafts follow.
    const output = (step: string) => {
      const heading = `Output of Step "${step}":\n`;
      const given = messages.map(text).findLast((t) => t.includes(heading));
      return given?.split(heading).at(-1)?.split('Output of Step "')[0] ?? "";
    };
    const version = field(messages, "version") || "x.y.z";
    // The approved notes, as the review Step's Output carries them.
    const approved = () =>
      (JSON.parse(output("review").match(/^\{[\s\S]*?^\}/m)?.[0] ?? "{}") as { draft?: string }).draft;

    // Before the Step rules: the Guide's know-how and the Designer's question may use their words.
    if (text(messages[0]).startsWith(GUIDE_OPENING))
      return new AIMessage(
        "This is the demo's stand-in model, a set of rules rather than a real model, so it can't really answer. Run Telemachus on your own Workspace and pick a real model for the Guide.",
      );

    // Before them too: a Retrospective is given the Workflow, instructions included.
    if (this.tools.some((t) => t.name === "submit_findings"))
      throw new Error(
        "This is the demo's stand-in model, a set of rules rather than a real model, so it can't make a Retrospective. Pick a Model Profile with a real model.",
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
    if (all.includes("ANNOUNCE the release")) {
      const notes = output("publish");
      const released = notes.match(/^# (Acme CLI .*)$/m)?.[1] ?? "The release";
      const announcement = `${released} is out, with ${changes(notes).length} changes. Its notes are in RELEASE_NOTES.md, and it is in the knowledge graph.`;
      if (toolResult) return new AIMessage(announcement);
      return call("write_file", { path: "ANNOUNCEMENT.md", content: `${announcement}\n` });
    }
    if (all.includes("RECORD this release")) {
      const notes = approved() ?? "";
      const released = notes.match(/^# Acme CLI (.*)$/m)?.[1] ?? version;
      if (toolResult) return new AIMessage(`Recorded Acme CLI ${released} in the knowledge graph.`);
      return call("memory__create_entities", {
        entities: [{ name: `Acme CLI ${released}`, entityType: "release", observations: changes(notes) }],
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
