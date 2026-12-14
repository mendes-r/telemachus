# 06: Judge Grader

**What to build:** a Benchmark Case can be graded by a judge: a model, through a Model Profile named in the Benchmark, grades what one Trial left behind against the Designer's rubric, and the report shows its reasoning. See [spec](../spec.md), "Judge Graders", and the [LLM judge panels note](../../../docs/research/llm-judge-panels.md).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A third Grader kind: a rubric, one judge Model Profile, and pass/fail or a score from 0 to 1. The Benchmark names the judge; both sides and every Benchmark Run use the same one.
- [ ] The judge sees the Trial's diff, its changed files (up to a size limit, stating any truncation), the Output of the Step it ended on, and the rubric, never the transcript and never another Trial. It answers a grade with reasoning in a fixed structured form, parsed like an Output.
- [ ] The grade and reasoning are kept in the Benchmark Run record and shown beside the Trial in the report.
- [ ] Before the start, a judge from a provider that only one side uses refuses the Benchmark Run, naming the judge and side; a judge from a provider both sides use, or neither, is allowed.
- [ ] Judge calls are counted in the Benchmark Run's cost, apart from the Trials'. A judge call that fails for an infrastructure reason is retried once, then reported separately with no grade.
- [ ] Until 07 lands, every report with a Judge Grader carries the validity note "judge not calibrated".
- [ ] The Case form offers the Judge Grader (rubric, judge, pass/fail or score); the Grader check skips it, as for Output Field Graders.
- [ ] Engine tests with a scripted judge: pass, fail and score; what the judge was shown; reasoning kept; provider rule refusal and allowance; infrastructure retry. Server route and report view-model tests.
