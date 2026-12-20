# 03: Delete one Measurement

**What to build:** Each finished Measurement in the **Measurements** band has **Delete**. It is unavailable while the Measurement is measuring, so the Designer stops it first.
- The confirmation names the **Comparisons** that use the Measurement, as baseline or candidate, and says they are deleted with it.
- Deleting removes those Comparisons, the local record and any Trial detail it kept, and its summary on the Benchmarks branch, as one commit. **Share** spreads the delete, and nothing is pushed until then.
- **Calibration Labels** and every other Measurement are untouched.
- The overview's mean grade and freshness fall back to the newest remaining Measurement.
- The engine refuses to delete a Measurement that is still measuring, and reports which Comparisons it deleted.
- The Guide's know-how gains **Delete**.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] HTTP app test: deleting a finished Measurement removes it from the list and its summary from the branch
- [ ] HTTP app test: deleting one that is measuring is refused
- [ ] HTTP app test: Comparisons that use it are deleted and reported, and other Comparisons survive
- [ ] HTTP app test: Calibration Labels on its Trials survive
- [ ] Sharing test: a Measurement deleted on one copy stays deleted after combining with a copy that didn't change it
- [ ] UI render test: Delete is shown on finished Measurements and unavailable while measuring
- [ ] UI render test: the confirmation names the Comparisons that go with it
- [ ] UI render test: the overview falls back to the newest remaining Measurement
- [ ] E2E: the benchmark smoke measures, deletes the Measurement and sees the band empty
- [ ] The Guide's know-how describes Delete, and its test passes
- [ ] `npm run check` and `npm run test:e2e` pass
