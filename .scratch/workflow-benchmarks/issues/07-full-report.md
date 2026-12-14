# The full report: reliability, guardrails, Case strips and the pre-start estimate

Status: blocked by 03

See [spec](../spec.md).

- [ ] pass^k and pass@k for each side when all grades are 0 or 1.
- [ ] Guardrails: cost per Run, Turns, duration and Visits, each with a paired interval and failed Trials included. Optional guardrail limits; when the candidate is better but breaks one, the verdict says both.
- [ ] A strip for each Case, showing each Trial's result on both sides and linking to the Trial in the Run view.
- [ ] Validity notes:
  - infrastructure errors
  - suspect Cases
  - Cases at 0% or 100% on both sides
  - Cases without a reference
  - the unattended and no-history differences
- [ ] Before start: the number of Trials, a cost estimate from past Runs of each Workflow Version (or "no estimate"), and the smallest detectable effect.
- [ ] The README gets a short Benchmark mode section: what it is, that Benchmarks are kept in `.telemachus/benchmarks/` (committed), and that results and Trial repositories are kept locally and git-ignored.
- [ ] Tests:
  - verdict-module tests for pass^k and pass@k, checked against hand-computed values
  - a unit test of the report view-model
  - one end-to-end smoke test: switch to Benchmark mode, run a one-Case Benchmark Run with a scripted model, and see a verdict
