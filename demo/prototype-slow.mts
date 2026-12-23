// PROTOTYPE, throwaway: the demo at a pace at which a Run can be watched, and a Guide with something to say.
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import { GUIDE_OPENING } from "../src/engine/guide.js";
import { DemoModel } from "./model.js";

const reply = DemoModel.prototype._generate;
DemoModel.prototype._generate = async function (messages: BaseMessage[]) {
  const all = JSON.stringify(messages.map((m) => m.content));
  const guide = JSON.stringify(messages[0]?.content).includes(GUIDE_OPENING);
  const ms = /GATHER the/.test(all)
    ? 2500
    : /REVIEW the draft/.test(all)
      ? 3000
      : /DRAFT release/.test(all)
        ? 5000
        : 1500;
  await new Promise((done) => setTimeout(done, guide ? 1000 : ms));
  if (!guide) return reply.call(this, messages);
  const text = [
    "To send work back for another try, make a loop:",
    "1. Select the reviewing Step and open its **Output** settings.",
    "2. Add a choice field, such as `verdict`, with the options `pass` and `revise`.",
    "3. Draw a second Transition from that Step back to the one that drafts.",
    "4. Give `revise` to the Transition going back, and `pass` to the one going on.",
    "",
    "_This is the prototype's sample answer: it is the same whatever you ask._",
  ].join("\n");
  return { generations: [{ message: new AIMessage(text), text }] };
};
await import("./server.js");
