# 01: Steps that can't ask are told no Operator is available

**What to build:** Today a text **Step** whose instruction or skill says "ask the user" has no way to ask. Its model replies with a question and stops calling tools, and `runStep` takes that reply as the **Step**'s **Output** (`interpreter.ts`, `output = reply`), so a question is handed on as if it were the answer. A JSON **Step** is nudged to call `extract` and submits an **Output** built on silent guesses.

Every **Step** that can't ask an **Operator Question** gets one line in its system prompt, after its instruction: no **Operator** is available during this **Step**; don't ask questions, decide, and state your assumptions in your **Output**. Until ticket 02 lands, that is every **Step**. See [ADR 0007](../../../docs/adr/0007-operator-questions-are-a-blocking-tool-with-no-authority.md).

**Blocked by:** none

**Status:** resolved

- [x] The system prompt of every **Step** ends with the "no Operator is available" line. The wording lives in one constant.
- [x] The line is the same on every **Provider**: an engine test through the scripted model and one through the fake host (`test/support/fake-host.ts`) both see it.
- [x] Existing prompt assertions are updated, not loosened.

## Comments

Telemachus doesn't guess from the wording of an instruction whether a **Step** needs to ask. Heuristics on prose are fragile, and the line is harmless for a **Step** that never meant to ask.
