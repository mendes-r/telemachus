# 02: Rename Benchmark Run to Measurement in everything the Designer reads

**What to build:** Wherever the Designer reads "Benchmark Run", they read **Measurement**:
- the band becomes **Measurements**;
- the Case panel's section;
- Benchmark mode's empty states;
- the Measure sheet;
- the Compare sheet and Comparison report;
- the Builder's newest-Measurement note;
- the **Delete Benchmark** confirmation ("Measurement summaries");
- notices and errors.

The Guide's know-how, README, `docs/`, SECURITY and CHANGELOG follow. ADRs 0018 and 0019 take the new term in place, with one line recording the old name. Research notes are left as written. **Reference Run**, **Benchmark Case** and **Benchmark** keep their names.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] No user-visible text, Guide know-how, README or doc outside `docs/research` says "Benchmark Run"
- [ ] ADRs 0018 and 0019 use Measurement, and note the old name once
- [ ] The CHANGELOG records the rename
- [ ] The Guide know-how test passes with the new bold names
- [ ] UI render tests and e2e that read these texts are updated and pass
- [ ] `npm run check` and `npm run test:e2e` pass
