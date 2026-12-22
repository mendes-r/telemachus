# Operator Questions are a blocking tool with no authority

A **Step** the Designer allows to ask (`questions: true`, a capability like `shell`) is offered an `ask_operator` tool. Calling it blocks until the Operator answers, and the answer is the tool's result. The Run stays running while it waits; the Step is shown as waiting for the Operator, and Cancel still works. Because every tool a Step calls is already Telemachus's code behind `SessionRequest.callTool`, this works the same on every Provider and needs no change to the host seam: the Step reads the answer between Turns, never mid-Turn.

An answer is text the model reads and nothing more. It never changes the Step's tools, skills, file paths, shell, Turn limit or attempts, never adds a Transition, and is never an approval: an approval Guard is passed only at the Guard. All of these are already enforced in code, so an answer that claims to grant something is refused like any other call.

An answer can also hold images (PNG, JPEG, GIF or WebP). An image is part of the answer and grants nothing either: whatever is written or drawn in it, the Step's tools, paths, limits and Guards stay as declared.

## Considered Options

- **A durable pause, like an approval Guard**: survives a restart, but resuming re-runs the Step's node from its start, so the conversation would be lost unless it were stored and every host could resume a session. Much larger, for a wait the Operator is usually present for.
- **Operator interjection** (speaking unasked): needs a new way to push a message into a host's loop part-way, on every adapter, or a hack that attaches it to the next tool result. Left for later, if asking turns out not to be enough.
- **Answers that grant a one-off permission**: would make the Operator a way around the Step's declared tools and paths, which is what Telemachus exists to prevent.

## Consequences

- If Telemachus stops while a Step is waiting, that attempt is lost, like any Step running at that moment.
- Whether a Step may ask is part of the Workflow Version, so Runs where a Step asked stay comparable in Performance. The questions asked and the time waited are measured, and the waiting time is left out of latency.
- An unattended Run must not block for ever. The Operator can say, at any time during a Run, that they are not answering; `ask_operator` then returns at once telling the Step to decide for itself and state its assumptions in its Output. The tool is still offered, so every Run of a Workflow Version sees the same tools. Run mode has no control for this at present: it is offered by the engine and the HTTP API only, and in the UI an Operator who will not answer cancels the Run.
- A Step that cannot ask is told in its system prompt that no Operator is available, so an instruction or skill that says "ask the user" yields stated assumptions rather than a question handed on as the Output.
- After the first "no Operator" reply in an attempt, further `ask_operator` calls in that attempt are refused, so a Step with unlimited Turns doesn't loop on instant replies. The refusal says only that Operator Questions are closed for the rest of the attempt, because the Operator may have switched answering back on since. A new attempt may ask again.
- Answers are kept per Step for the rest of the visit, in graph state like feedback, so a Resume, a failed Guard or a rejection doesn't ask the Operator the same thing again. A new visit, when a loop returns to the Step, starts with none. Answers never reach an Eval, nor later Steps outside the Step's Context Bound (ADR 0010).
- An answer's images are held in Telemachus's memory until the Run finishes, pauses included, and never written to disk. The events, the graph state and a Context Bound's transcript hold each image's id, type and size only. After a restart they are gone, and a Step that runs again is told so. What this costs a Context Bound is in [ADR 0010](0010-telemachus-owns-the-context-of-a-context-bound.md).
- Every `ask_operator` call counts as an Operator Question in the Step's Measure, including refused ones. Waiting time is the union of the waits, so two questions asked at once don't take more out of latency than the time that passed. No question or answer text goes to the trace; the span carries only the outcome and the time waited.
- Each host must not give up on, or move to the background, a tool call that waits for minutes. The Claude Agent SDK documents in-process tool calls as unbounded by default; the Copilot SDK documents no limit for its own tools. Both are to be confirmed by smoke tests.
