# 01: Win-based Verdict

**What to build:** every Benchmark Run's headline says how often the candidate's Trials beat the baseline's on the same Benchmark Case, with a 95% interval, and the Verdict and Margin are stated in those terms. See [spec](../spec.md), "The verdict", and the [LLM judge panels note](../../../docs/research/llm-judge-panels.md) on pairing and the permutation test.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Within a Case, baseline Trial *i* is paired with candidate Trial *i* in planned order and scored +1, 0 or −1 from their grades (higher wins, equal ties), for every Grader kind; a Trial without a graded partner is left out.
- [ ] The win score is the mean of the per-Case averages, with the existing paired t-interval across Cases and an exact sign-flip permutation test as the check. No bootstrap.
- [ ] The Margin is in wins (pairs out of 100, default 10), fixed at the start; the five Verdicts follow the existing rules on the win score.
- [ ] The smallest detectable effect and the "Cases needed" estimate are in win-score terms.
- [ ] The mean-grade difference stays as a secondary figure where grades exist.
- [ ] Benchmark Runs recorded before this change keep and show their stored mean-grade verdict.
- [ ] The report's headline, history chips and New Benchmark Run form use the new wording; GLOSSARY's Verdict and Margin already match.
- [ ] Verdict-module table tests: hand-computed pairs, ties, unequal Trial counts, a single Case, zero spread, each Verdict, and the permutation test against a hand enumeration. A report view-model test of the headline.
