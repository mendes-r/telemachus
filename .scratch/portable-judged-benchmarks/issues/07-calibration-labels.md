# 07: Calibration Labels

**What to build:** the Designer labels Trials' results by hand, the labels are committed in the Benchmark with what they grade, and Telemachus measures the judge against them and decides how far to trust it. See [spec](../spec.md), "Calibration".

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] From the report, the Designer labels a finished Trial's result pass/fail (or a score). The label is written into the Benchmark with a copy of what the judge was shown, for the Designer to commit.
- [ ] Agreement is Cohen's κ (scores rounded to pass/fail at 0.5), per judge, with the number of labels it rests on, and labels of every Benchmark Run of that Benchmark count.
- [ ] Defaults: refused below 30 labels or κ below 0.4; fully trusted from 100 labels and κ ≥ 0.6. A Benchmark may raise these, never lower them.
- [ ] Below full trust, the report says "judge not yet fully calibrated (n labels, κ = …)"; the record stores the calibration state the Benchmark Run ran under.
- [ ] The labelling view reminds the Designer to label plenty of fails and shows how many of each they have.
- [ ] Verdict-module (or calibration-module) tests of κ against hand-computed values. Engine tests: thresholds refuse, warn and pass; raising works, lowering is refused. One end-to-end test labels a result and sees the count change.
