# 04: Measuring Operator Questions

**What to build:** A **Run** where a **Step** asked stays comparable with any other **Run** of its **Workflow Version**: whether a **Step** may ask is part of the version, so nothing is marked or left out of Performance. What changes is what is measured.

- Two new fields of a **Step**'s Measure: the number of **Operator Questions** asked, and the time spent waiting for answers.
- The waiting time is taken out of `latencyMs`, so a slow answer doesn't make a **Workflow Version** look slow.
- Turns are unchanged: an **Operator Question** is a tool call, and takes no Turn of its own.
- An `execute_tool ask_operator` span covers each wait, with the outcome and the time waited as attributes (`telemachus.question.outcome`, `telemachus.question.wait_ms`). No question or answer text goes to the trace, as for every other tool span.

**Blocked by:** 02

**Status:** resolved

- [x] A **Step**'s Measure has the question count and the waiting time; both add up across attempts like tokens and Turns, and appear in the Run total.
- [x] `latencyMs` excludes the waiting time. A test with a scripted wait shows it.
- [x] Performance version means include both new fields, and the Performance and Run view tables show them.
- [x] A **Run** in which a **Step** asked is included in version comparisons like any succeeded, non-Draft **Run**.
- [x] The trace has one `ask_operator` span per **Operator Question**, with outcome and waiting time, and no question or answer text (telemetry test).
- [x] Runs recorded before this ticket still load, with both fields as 0.
