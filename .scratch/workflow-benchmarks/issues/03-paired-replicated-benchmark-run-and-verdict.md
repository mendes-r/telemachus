# The paired, repeated Benchmark Run with its verdict

Status: blocked by 02

See [spec](../spec.md). This turns the single Trial into the real comparison.

- [ ] A pure verdict module takes grades per Case and side, K and the margin. It returns:
  - each side's mean
  - the paired mean difference
  - the 95% interval (Student's t on per-Case differences)
  - the verdict: better / better but not by the margin / worse / no meaningful difference / can't tell
  - the smallest detectable effect
  - for "can't tell", an estimate of the Cases needed
- [ ] Table tests for the verdict module:
  - the research note's worked example, giving about [+4, +26] and "better", and "better, but not by the margin" at a 5-point margin
  - one case per verdict
  - a single Case
  - zero spread
- [ ] A Benchmark Run plans Cases × 2 × K Trials. K defaults to 5 and the margin to 5 points; both are fixed at start. The order comes from an injected random source, with the sides interleaved. Trials run under a concurrency limit of 1–8, default 2.
- [ ] Grader check before spending: each Grader must fail on the untouched Case commit, which blocks the start otherwise. It must pass on the reference when there is one. A missing reference only warns.
- [ ] A failed Run, or one paused as exhausted, is graded 0. An infrastructure failure is retried once, then reported separately with no grade.
- [ ] A Case is marked suspect when every Trial on both sides fails it.
- [ ] Benchmark mode gets its dock:
  - **Benchmarks**
  - **Benchmark Runs**: history with verdict chips
  - **New Benchmark Run**: K, margin and concurrency
  - **main area**: the headline (both means, the difference, the interval, the verdict) and live progress
- [ ] The record is saved after every Trial. The report notes that questions went unanswered, Guards were approved automatically and Trials had no git history.
- [ ] Engine tests cover interleaving under a seeded random source, the concurrency limit, the Grader check, and exhausted and infrastructure failures.
