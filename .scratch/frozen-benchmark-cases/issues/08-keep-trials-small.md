# 08: Keep Trials small

**What to build:** Once a **Trial** is graded, its **Benchmark Run**'s summary keeps its measurements, grade, the **Grader**'s reasoning and its diff, compressed. Its full Run record and **Trial repository** are deleted, unless the **Designer** ticked "keep Trial detail" when starting the **Benchmark Run**, in which case both are kept locally as today.

**Blocked by:** 04

**Status:** resolved

- [x] After grading, by default, no **Trial** Run record or **Trial repository** remains; the summary holds measurements, grade, reasoning and a compressed diff
- [x] With "keep Trial detail", both are kept and open from the report
- [x] **Comparisons** and reports work from the summary alone
- [x] The Measure wizard has the option; `guide-know-how.md` and `docs/benchmarks.md` updated; `npm run check` passes
