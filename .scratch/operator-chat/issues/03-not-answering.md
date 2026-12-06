# 03: The Operator can stop answering

**What to build:** An unattended **Run** must not block for ever on a **Step** that may ask. The **Operator** can say, at any time during a **Run**, whether they are answering. While they are not:

- `ask_operator` returns at once: no **Operator** is available; decide for yourself, and state in your **Output** what you assumed. The tool is still offered, so every **Run** of a **Workflow Version** sees the same tools.
- A pending **Operator Question** is answered that way the moment the switch is flipped.
- After the first such reply in an attempt, further `ask_operator` calls in that attempt are refused, saying the **Operator** is not answering, so a **Step** with unlimited Turns doesn't loop on instant replies.

The **Operator** can switch answering back on; later **Operator Questions** wait again.

**Blocked by:** 02

**Status:** resolved

- [x] `Runs.setAnswering(id, boolean)` and an endpoint for it; the state is part of the Run record and survives a pause.
- [x] A **Run** can be started not answering, and switched either way while running or paused.
- [x] While not answering, `ask_operator` returns the "decide for yourself" text immediately, recorded with outcome `no-operator` and zero time waited.
- [x] Switching to not answering while a **Step** waits answers that **Operator Question** with outcome `no-operator`.
- [x] A second `ask_operator` call in the same attempt after a `no-operator` reply is refused and recorded as `refused`. A new attempt may ask again.
- [x] The Run view shows the switch beside Cancel, and which way it is set.
- [x] Engine and e2e tests cover each case.
