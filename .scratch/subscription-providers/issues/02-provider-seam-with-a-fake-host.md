# 02: A Provider seam, a fake host, and Resume after a subscription limit

**What to build:** Today every **Step** and **Eval** gets a LangChain chat model from `createChatModel`, and `runStep` drives the Turn loop itself. A subscription **Provider** (Claude Code, Copilot) runs the loop inside its own runtime instead. This ticket adds the seam both hosts will plug into, proven with a fake host, so tickets 03 and 04 are only adapters.

What stays in Telemachus whatever the **Provider** is ([ADR 0006](../../../docs/adr/0006-subscription-providers-run-only-the-model.md)):

- The system prompt: **Workspace Context**, Required Skills, the Available Skills list, and the instruction. It is the same text on every **Provider**.
- The tools: `load_skill`, file tools, shell, the **Step**'s declared MCP tools, and `extract` for JSON Outputs. A host gets them as custom tools whose handlers are Telemachus's code, so path limits, refusal of undeclared tools, skill loading and their events don't change.
- Turn counting: the host reports each model call, the engine counts Turns, and it aborts the host when a **Step** reaches its limit (or never, with `unlimited`, from ticket 01).
- Output: a text **Step**'s last reply, or the arguments of its `extract` call. Guards, retries, feedback and branching on `next` don't change.
- Measurement: tokens per Turn, activity streaming, and per-Turn chat spans come from the host's own events.

A host adapter only starts a session in the **Run**'s worktree with that prompt and those tools, sends the opening messages, reports Turns, usage and streamed text, and stops when asked.

**Subscription limits.** An adapter can report "limit reached", with a reset time when the host gives one. The engine then pauses the **Run** for the **Operator** instead of failing it. A new **Resume** action, offered only for this kind of pause, re-runs the interrupted **Step** from its start. The interrupted attempt doesn't count against `maxAttempts`, but its tokens and Turns are still measured. Finished **Steps** stay as checkpointed.

**Evals.** The judge goes through the same seam, so an **Eval** can use a subscription **Provider**.

**Blocked by:** 01

**Status:** resolved

- [x] `provider` accepts `claude-code` and `copilot`. Until tickets 03 and 04 land, a **Workflow** using them fails validation with a clear problem.
- [x] A fake host adapter for tests runs a scripted sequence of Turns through the seam, calling Telemachus's tools by name.
- [x] Engine tests through the fake host show the same behaviour as through the scripted chat model. They cover:
  - the Step's prompt;
  - only declared tools offered, and an undeclared call refused;
  - skills loaded on demand;
  - file paths confined;
  - JSON Output through `extract`, with schema retries and branching;
  - the Turn limit aborting the host, and `unlimited` letting it run;
  - Turns and tokens measured.
- [x] A fake-host "limit reached" pauses the **Run**. The pause records the reason and the reset time.
- [x] Resume re-runs the interrupted **Step** without counting an attempt, then the **Run** continues. Resume is refused for other pauses, and for **Runs** that aren't paused.
- [x] `POST /api/runs/:id/resume`, and a Resume button in the Run view for a limit pause, sit beside Cancel.
- [x] An **Eval** whose judge uses the fake host records its score.
- [x] The existing scripted-model tests pass unchanged.

## Comments

Resuming a pause for exhausted attempts is still out of scope (see `ui-architecture` ticket 04). The Resume path here should not make that harder.
