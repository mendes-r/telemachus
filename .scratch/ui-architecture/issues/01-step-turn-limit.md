# 01: Turn limit per Step

**What to build:** A **Step** repeats **Turns** until it produces its **Output**. The limit was a constant in the engine (`MAX_MODEL_TURNS = 25`), so a **Designer** couldn't see it or change it. It is now a setting of the **Step**, `maxTurns` (a whole number of 1 or more, default 25), edited in the Step panel in Builder mode. A **Step** that reaches its limit without an **Output** fails the **Run**, with an error naming the Step and the limit.

There is no separate "ReAct mode": a **Step** with tools already loops, and a **Step** without tools takes one **Turn**. The setting is the bound on the loop.

**Blocked by:** none

**Status:** resolved

- [x] `maxTurns` is part of the Workflow schema (whole number, at least 1, default 25) and round-trips through the YAML; the file only holds it when it differs from the default
- [x] The Step panel edits it; the schema-coverage check and the round-trip test cover it
- [x] The schema rejects a value below 1, a fraction, or a non-number
- [x] The interpreter uses the Step's limit; the failure message names the Step and the limit
- [x] Engine tests script a model that calls tools forever: text and JSON Steps fail at their own limit, the default is 25, a Step can finish on its last Turn, and a limit of 1 works
- [x] GLOSSARY.md's **Turn** entry says the Designer sets the limit per Step

## Comments

Also fixed here: a text Step that reached the old limit while still calling tools used to report `succeeded` with an empty Output and the Run carried on; only JSON Steps failed. Both now fail.

The limit fails the Run at once rather than counting as a failed attempt, so `maxAttempts` and `onExhausted` still govern Guards only. Retrying a loop that already ran away would cost up to `maxAttempts` times the limit in tokens. If that trade-off should go the other way, the change is confined to the end of `runStep` in `src/engine/interpreter.ts`.

"Maximum attempts" now uses the same whole-number field as "Maximum Turns": it keeps what is typed instead of snapping back when cleared.
