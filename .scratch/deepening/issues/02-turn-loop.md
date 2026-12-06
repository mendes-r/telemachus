# 02: One Turn loop for Steps and Eval judges

**What to build:** `runStep` (`interpreter.ts:161-447`, about 290 lines) mixes building the prompt, building the tools, `ask_operator`, counting **Turns** with a stop controller, and chat spans. `scoring.ask` (`scoring.ts:32-57`) re-implements the `SessionRequest` contract by hand with `usage() {}`, so an **Eval**'s tokens and cost are never measured, and judges get no chat spans.

Create `src/engine/turn-loop.ts` with `runTurns({ host, model, systemPrompt, opening, tools, turnLimit, signal, trace, emit }) → { output, usage, turns, limit? }`. It owns everything in `runStep` from `request` onwards:
- dispatching `callTool`;
- refusing tools that were not offered, and any call once the **Step** is over;
- `endsStep` and the "Submit your final Output" re-prompt;
- counting **Turns** and enforcing the **Turn** limit;
- totalling usage per unit;
- opening and closing chat spans;
- turning `LimitReachedError` into a returned `limit`.

`runStep` keeps only building the prompt and the tools: skills, `ask_operator`, `extract`, and declared tools. `runTurns` returns raw usage per unit, and callers get cost from `catalog.costOf` (ticket 01).

**Evals.** A judge runs through `runTurns` with no tools and `turnLimit: 1`, under the **Step**'s span, and `scoring.ask` is deleted. Each `EvalResult` carries its usage and its cost per unit. Per `.scratch/subscription-providers/issues/06-judge-limit-pauses-the-run.md` (resolved), a judge's tokens, Turns and cost already count towards its **Step**'s Measure, announced after the **Evals** (`step-measured` follows `step-output`): keep that behaviour and its tests, now fed from `runTurns`. Carrying usage on `EvalResult` as well is for showing **Eval** cost later, so do not add it to the Measure twice. Showing **Eval** cost in the UI is a later ticket. A judge that hits a subscription limit is still recorded as an **Eval** error carrying the limit's reason. The **Run** does not pause, because an **Eval** never affects which **Transition** the **Run** takes.

No glossary change: the module is named after **Turn**. "Session" is avoided.

**Blocked by:** 01

**Status:** resolved

- [x] `runTurns` is the only implementer of `SessionRequest` in the engine. `runStep` and `runEvals` both call it.
- [x] `EvalResult` carries usage and cost per unit, shown for an API judge, a Claude Code judge and a Copilot judge with the fakes. Judges produce chat spans.
- [x] A judge that hits a subscription limit gives an **Eval** error with the limit's reason, and the **Run** carries on.
- [x] `test/engine/turn-loop.test.ts`, using `FakeHost`, covers the **Turn** limit, unlimited **Turns**, `extract` and the re-prompt, refusals, calls after the end, usage per unit, chat spans, and limit-to-value. The matching cases in `turn-limit.test.ts` go, leaving a couple of end-to-end **Run** cases.
- [x] `npm run check` passes.
