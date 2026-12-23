import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";
import type { HostAdapter, SessionRequest } from "../../src/engine/index.js";
import { NOT_RUN } from "../../src/engine/host.js";
import { runTurns, type TurnEvent, type TurnTool } from "../../src/engine/turn-loop.js";
import { Telemetry } from "../../src/engine/telemetry.js";
import { FakeHost, type FakeTurn } from "../support/fake-host.js";

const model = { provider: "claude-code", model: "m" };

/** A tool that records its calls and answers "ok". */
function work() {
  const calls: unknown[] = [];
  const tool: TurnTool = {
    name: "work",
    description: "Does work.",
    inputSchema: { type: "object" },
    async run(args) {
      calls.push(args);
      return { text: "ok" };
    },
  };
  return { tool, calls };
}

/** A tool that ends the loop, handing on its arguments as the Output. */
const extract: TurnTool = {
  name: "extract",
  description: "Submit.",
  inputSchema: { type: "object" },
  endsStep: true,
  async run(args) {
    return { text: "Output received.", endsStep: true, output: JSON.stringify(args) };
  },
};

const callsWork = (n: number): FakeTurn[] => Array.from({ length: n }, () => ({ calls: [{ name: "work" }] }));

function loop(host: HostAdapter, extra: Partial<Parameters<typeof runTurns>[0]> = {}) {
  const events: TurnEvent[] = [];
  const promise = runTurns({
    host,
    model,
    systemPrompt: "sys",
    opening: ["go"],
    tools: [],
    turnLimit: Infinity,
    cwd: "/tmp",
    emit: (e) => events.push(e),
    ...extra,
  });
  return { events, promise };
}

describe("runTurns", () => {
  it("stops at the Turn limit with no Output when the model is still calling tools", async () => {
    const host = new FakeHost(callsWork(10));
    const { promise } = loop(host, { tools: [work().tool], turnLimit: 3 });
    const result = await promise;
    expect(result.output).toBeUndefined();
    expect(result.turns).toBe(3);
    expect(host.turns).toBe(3);
    expect(host.sessions[0].closed).toBe(true);
  });

  it("lets the model answer on its last Turn", async () => {
    const host = new FakeHost([...callsWork(1), { text: "Done." }]);
    const { promise } = loop(host, { tools: [work().tool], turnLimit: 2 });
    expect(await promise).toMatchObject({ output: "Done.", turns: 2 });
  });

  it("runs 100 tool Turns and an answer with unlimited Turns, announcing each Turn", async () => {
    const host = new FakeHost([...callsWork(100), { text: "Done at last." }]);
    const { promise, events } = loop(host, { tools: [work().tool] });
    expect(await promise).toMatchObject({ output: "Done at last.", turns: 101 });
    expect(events.filter((e) => e.type === "turn")).toHaveLength(101);
    expect(events.filter((e) => e.type === "turn").at(-1)).toEqual({ type: "turn", turn: 101 });
    expect(host.sessions[0].request.turnLimit).toBeUndefined();
  });

  it("passes a finite limit to the host as its backstop", async () => {
    const host = new FakeHost([{ text: "x" }]);
    await loop(host, { turnLimit: 4 }).promise;
    expect(host.sessions[0].request.turnLimit).toBe(4);
  });

  it("takes the Output from the tool that ends the Step", async () => {
    const host = new FakeHost([{ calls: [{ name: "extract", args: { a: 1 } }] }]);
    const { promise } = loop(host, { tools: [extract] });
    expect(await promise).toMatchObject({ output: '{"a":1}', turns: 1 });
    expect(host.sessions[0].results[0]).toEqual({ text: "Output received.", endsStep: true });
  });

  it("asks again to submit when a reply ends without calling the ending tool", async () => {
    const host = new FakeHost([{ text: "I am done." }, { calls: [{ name: "extract", args: { a: 2 } }] }]);
    const { promise } = loop(host, { tools: [extract] });
    expect(await promise).toMatchObject({ output: '{"a":2}', turns: 2 });
    expect(host.sessions[0].sent).toEqual([["go"], ["Submit your final Output by calling the extract tool."]]);
  });

  it("does not ask again once the Turn limit is used up", async () => {
    const host = new FakeHost([{ text: "I am done." }, { text: "never" }]);
    const { promise } = loop(host, { tools: [extract], turnLimit: 1 });
    expect((await promise).output).toBeUndefined();
    expect(host.turns).toBe(1);
  });

  it("refuses a tool that was not offered, recording the refusal and naming what is offered", async () => {
    const { tool, calls } = work();
    const host = new FakeHost([{ calls: [{ name: "rm", args: { x: 1 } }] }, { text: "Fine." }]);
    const { promise, events } = loop(host, { tools: [tool] });
    expect((await promise).output).toBe("Fine.");
    const text = 'Tool "rm" is not available to this Step. Available tools: work.';
    expect(host.sessions[0].results[0]).toEqual({ text, isError: true });
    expect(events).toContainEqual({ type: "refused", tool: "rm", args: { x: 1 }, result: text });
    expect(calls).toEqual([]);
  });

  it("runs only extract of a reply that also calls other tools, answering the others NOT_RUN", async () => {
    for (const calls of [
      [{ name: "work" }, { name: "extract", args: { a: 1 } }],
      [{ name: "extract", args: { a: 1 } }, { name: "work" }],
    ]) {
      const { tool, calls: ran } = work();
      const host = new FakeHost([{ calls }]);
      const { promise } = loop(host, { tools: [tool, extract] });
      expect((await promise).output).toBe('{"a":1}');
      expect(ran).toEqual([]);
      expect(host.sessions[0].results).toContainEqual(NOT_RUN);
      expect(host.sessions[0].results).toHaveLength(2);
    }
  });

  it("records a call to a tool that was not offered as refused once, forwarded by the adapter or not", async () => {
    const host = new FakeHost([{ calls: [{ name: "rm", args: { x: 1 } }] }, { text: "Fine." }]);
    const { promise, events } = loop(host, { tools: [work().tool] });
    await promise;
    expect(events.filter((e) => e.type === "refused")).toHaveLength(1);
    // An adapter whose SDK rejects the call itself announces it and never forwards it.
    const silent: HostAdapter = {
      async startSession(request: SessionRequest) {
        return {
          async send() {
            request.turnStarted();
            request.replyCalls("r1", [{ name: "rm", callId: "c1" }]);
            return "done";
          },
          async close() {},
        };
      },
    };
    const again = loop(silent, { tools: [work().tool] });
    await again.promise;
    expect(again.events.filter((e) => e.type === "refused")).toHaveLength(1);
  });

  it("records no refusal for the other calls of a reply that submits the Output", async () => {
    const host = new FakeHost([{ calls: [{ name: "rm" }, { name: "extract", args: { a: 1 } }] }]);
    const { promise, events } = loop(host, { tools: [extract] });
    await promise;
    expect(events.filter((e) => e.type === "refused")).toEqual([]);
  });

  it("judges each call on its own when the adapter never announces a reply's calls", async () => {
    const { tool, calls: ran } = work();
    const host = new FakeHost([{ unannounced: true, calls: [{ name: "work" }, { name: "extract", args: { a: 1 } }] }]);
    const { promise } = loop(host, { tools: [tool, extract] });
    expect((await promise).output).toBe('{"a":1}');
    expect(ran).toHaveLength(1);
  });

  it("lets a tool that is not offered answer when it is listed as unoffered", async () => {
    const host = new FakeHost([{ calls: [{ name: "work" }] }, { text: "Fine." }]);
    const { tool, calls } = work();
    const { promise } = loop(host, { unoffered: [tool] });
    await promise;
    expect(calls).toHaveLength(1);
  });

  it("answers any call made after the Output as over, without running it", async () => {
    const { tool, calls } = work();
    const results: unknown[] = [];
    const host: HostAdapter = {
      async startSession(request: SessionRequest) {
        return {
          async send() {
            request.turnStarted();
            await request.callTool("extract", { a: 1 });
            results.push(await request.callTool("work", {}));
            return "";
          },
          async close() {},
        };
      },
    };
    const { promise } = loop(host, { tools: [tool, extract] });
    expect((await promise).output).toBe('{"a":1}');
    expect(results).toEqual([{ text: "This Step is over; no more tools can be run.", isError: true, endsStep: true }]);
    expect(calls).toEqual([]);
  });

  it("totals usage per unit and returns it raw", async () => {
    const host = new FakeHost([
      { calls: [{ name: "work" }], usage: { inputTokens: 10, outputTokens: 2, estimatedCostUsd: 0.5 } },
      { text: "Done.", usage: { inputTokens: 5, outputTokens: 1, credits: 3 } },
    ]);
    const { promise } = loop(host, { tools: [work().tool] });
    expect((await promise).usage).toEqual({ inputTokens: 15, outputTokens: 3, estimatedCostUsd: 0.5, credits: 3 });
  });

  it("returns the subscription limit as a value, with the usage up to it", async () => {
    const host = new FakeHost([
      {
        usage: { inputTokens: 7, outputTokens: 1 },
        limit: { reason: "Limit reached.", resetsAt: "2030-01-01T00:00:00Z" },
      },
    ]);
    const result = await loop(host).promise;
    expect(result).toMatchObject({
      limit: { reason: "Limit reached.", resetsAt: "2030-01-01T00:00:00Z" },
      turns: 1,
      usage: { inputTokens: 7, outputTokens: 1 },
    });
    expect(result.output).toBeUndefined();
  });

  it("opens one chat span per Turn under the given span, with its own usage, and closes them all", async () => {
    const exporter = new InMemorySpanExporter();
    const telemetry = new Telemetry(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
    const parent = telemetry.stepSpan(telemetry.runSpan({ id: "r", workflowName: "w", workflowId: "w" }), {
      runId: "r",
      id: "s",
      attempt: 1,
    });
    const host = new FakeHost([
      { calls: [{ name: "work" }], usage: { inputTokens: 10, outputTokens: 2 } },
      { text: "Done.", usage: { inputTokens: 5, outputTokens: 1 } },
    ]);
    await loop(host, { tools: [work().tool], trace: { telemetry, span: parent } }).promise;
    const chats = exporter.getFinishedSpans().filter((s) => s.name === "chat m");
    expect(chats.map((s) => s.attributes["gen_ai.usage.input_tokens"])).toEqual([10, 5]);
    expect(chats.map((s) => s.attributes["gen_ai.usage.output_tokens"])).toEqual([2, 1]);
    expect(chats.every((s) => s.parentSpanContext?.spanId === parent.spanContext().spanId)).toBe(true);
  });

  it("closes the chat span with the error when the host fails, and rethrows", async () => {
    const exporter = new InMemorySpanExporter();
    const telemetry = new Telemetry(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
    const parent = telemetry.stepSpan(telemetry.runSpan({ id: "r", workflowName: "w", workflowId: "w" }), {
      runId: "r",
      id: "s",
      attempt: 1,
    });
    const host: HostAdapter = {
      async startSession(request) {
        return {
          async send() {
            request.turnStarted();
            throw new Error("boom");
          },
          async close() {},
        };
      },
    };
    await expect(loop(host, { trace: { telemetry, span: parent } }).promise).rejects.toThrow("boom");
    const [chat] = exporter.getFinishedSpans().filter((s) => s.name === "chat m");
    expect(chat.attributes["error.type"]).toBe("Error");
  });

  it("makes no further model call once the signal is aborted", async () => {
    const stop = new AbortController();
    const host = new FakeHost(callsWork(50));
    const { tool } = work();
    const counting: TurnTool = {
      ...tool,
      async run() {
        if (host.turns >= 2) stop.abort();
        return { text: "ok" };
      },
    };
    await expect(loop(host, { tools: [counting], signal: stop.signal }).promise).rejects.toThrow();
    expect(host.turns).toBeLessThanOrEqual(3);
  });

  it("makes a refused call again on the last Turn, which has been counted already", async () => {
    const show: TurnTool = {
      ...work().tool,
      run: async () => ({ text: "Look", images: [{ id: "i", type: "image/png", size: 1, data: "AA==" }] }),
    };
    const host = new FakeHost([{ calls: [{ name: "work" }] }, { refusesImage: "counted" }, { text: "Done." }], {
      seesImages: true,
    });
    const { promise } = loop(host, { tools: [show], turnLimit: 2 });
    expect(await promise).toMatchObject({ output: "Done.", turns: 2 });
  });
});
