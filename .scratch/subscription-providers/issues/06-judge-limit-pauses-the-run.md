# 06: An Eval judge that hits a subscription limit

**What to build:** Decide what should happen when an **Eval**'s judge reaches a subscription limit, then make the engine do it. Today `runEvals` records the limit as that **Eval**'s error and the **Run** carries on, because the **Step**'s **Output** is already accepted. The judge's tokens and cost are also dropped, so a judge on a subscription **Provider** is never measured.

**Blocked by:** none

**Status:** resolved

## Options

- **Keep recording an Eval error.** The **Run** isn't held up by a score, and an **Eval** never decides which **Transition** a **Run** takes. The cost is a missing score the **Operator** has no way to fill in later.
- **Pause the Run, and let Resume re-run the Evals only.** The score is not lost, but a **Run** that could have finished now waits for a limit reset, and Resume would need a second meaning: re-run the interrupted **Step** for a Step limit, re-run its **Evals** for a judge limit.
- **Record the error and offer to re-score later.** A new action on a finished **Run**. The most work, and ticket 02 deliberately keeps Resume to one meaning.

Whichever is chosen:

- [x] A judge on a subscription **Provider** has its tokens, Turns and cost measured, so the **Step**'s Measure and the per-unit cost from ticket 05 count it. Today they don't, on any **Provider**.
- [x] The event stream and the Run view say what happened to the **Eval**.
- [x] An engine test through the fake host covers a judge that reports "limit reached".

## Comments

Ticket 02 says "An **Eval** whose judge uses the fake host records its score" and that a limit pauses the **Run**. It doesn't say which wins for a judge. The code review found the gap; the current behaviour was chosen by the implementer, not decided.

**Decision:** keep recording an Eval error (the first option). A judge that reaches its limit leaves the Eval unscored, flagged `limited`, and the Run carries on. The Run view shows "limit reached". A judge tokens, Turns and cost count towards its Step Measure, which is now announced after the Evals, so `step-measured` follows `step-output`.
