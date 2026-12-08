# 03: Retries, loops, entry and pauses inside a Context Bound

**What to build:** A **Context Bound** behaves predictably whenever the Run doesn't simply go forward:

- A retry, after a failed **Guard**, an Operator rejection or a resume after a pause, restarts from the context the Step inherited, plus the feedback. The failed attempt's own part never reaches later Steps.
- A loop back to a Step in the same bound continues the growing context. The visit's own attempts, spend and Answers reset as they do today.
- Entering the bound from a Step outside it starts a fresh context at the entry Step.
- A branch inside the bound continues the context along whichever path the Run takes.
- The bound's transcript is stored with the Run record, in the git-ignored Run store. Approval pauses, subscription-limit pauses and restarts of Telemachus keep it, and deleting the Run deletes it.

See the spec (`../spec.md`) and ADR 0010.

**Blocked by:** 01 (Tracer bullet)

**Status:** ready-for-agent

- [ ] Through the engine with scripted chat models: a retry after a failed Guard and one after a rejection don't contain the failed attempt, and do contain the feedback.
- [ ] A loop inside a bound continues the context. A loop to a Step outside any bound still starts fresh.
- [ ] A Transition from outside into the middle of a bound starts a fresh context there, and later Steps continue that one.
- [ ] A branch inside a bound continues the context on the path taken.
- [ ] A Run paused at an approval or a subscription limit and then resumed keeps the context. So does a Run resumed after the engine is reopened.
- [ ] Deleting a Run deletes its transcript.
- [ ] `npm run check` passes.
