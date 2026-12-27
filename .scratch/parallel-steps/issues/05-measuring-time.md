# 05: Elapsed time

**What to build:** A Run says how long it worked, not only how long its Steps worked added up.

`run-times.ts` keeps one open Turn, pause and Visit for the whole Run. Each needs to be kept per Visit.

**Blocked by:** 02

**Status:** open

- [ ] A Run with two overlapping Steps has an elapsed time shorter than the sum of theirs, and waits are left out of it.
- [ ] Measurements, Comparisons and the duration Guardrail use it. A record without it uses the sum.
- [ ] The Retrospective's split of each Visit's time is right when Visits overlap.
- [ ] `docs/benchmarks.md` says what duration means.
