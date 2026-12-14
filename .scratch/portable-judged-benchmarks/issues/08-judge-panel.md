# 08: Judge Panel

**What to build:** a Judge Grader can be a panel of 3–5 judges from different providers, combined by vote, with each judge's vote kept and the Trials it splits on listed for labelling. See [spec](../spec.md), stories 18–20, and the [LLM judge panels note](../../../docs/research/llm-judge-panels.md).

**Blocked by:** 07

**Status:** ready-for-agent

- [ ] A Judge Grader names one judge or a panel of 3–5 Model Profiles from at least 3 different providers; otherwise it is refused with the reason.
- [ ] The panel's grade is the majority for pass/fail (a tie fails) and the mean for scores; every member's grade and reasoning are kept and shown.
- [ ] The provider rule from 06 applies to every member.
- [ ] Trials on which the panel split are listed in the report, ready to label.
- [ ] κ is shown per member and for the panel; the thresholds from 07 apply to the panel's grade.
- [ ] Engine tests with scripted judges: majority, tie, mean, a member's infrastructure failure, split listing, and provider rules. Report view-model test of the votes.
