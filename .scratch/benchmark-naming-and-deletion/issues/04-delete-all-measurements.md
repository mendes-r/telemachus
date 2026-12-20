# 04: Delete all Measurements of a Workflow

**What to build:** The **Measurements** band has **Delete all Measurements** for the open Workflow, so the Designer can start measuring fresh without losing their Benchmark.
- It is unavailable while any of that Workflow's Measurements is measuring.
- Its confirmation gives the counts: "Delete 5 Measurements and 3 Comparisons of {Workflow}? Its Benchmark Cases are kept."
- It removes every Measurement and Comparison of that Workflow, as for a single delete, with one commit on the Benchmarks branch.
- **Benchmark Cases**, their criteria and **Calibration Labels** are kept, and other Workflows are untouched.
- The band then shows its empty state.
- The Guide's know-how gains **Delete all Measurements**.

**Blocked by:** 03

**Status:** ready-for-agent

- [ ] HTTP app test: Delete all removes only that Workflow's Measurements and Comparisons, and keeps its Cases, criteria and Calibration Labels
- [ ] HTTP app test: Delete all is refused while one of that Workflow's Measurements is measuring
- [ ] HTTP app test: Delete all returns the counts
- [ ] UI render test: the control is unavailable while measuring
- [ ] UI render test: the confirmation's counts are shown
- [ ] UI render test: the band shows its empty state afterwards
- [ ] The Guide's know-how describes Delete all Measurements, and its test passes
- [ ] `npm run check` and `npm run test:e2e` pass
