# Limit pauses resume by themselves, and there is a budget and a Stop button

Status: blocked by 03

See [spec](../spec.md).

- [ ] When a Trial pauses on a subscription limit, the whole Benchmark Run pauses. It resumes at the reset time by an injected clock, added to `openEngine`'s options with the real clock as default. The interrupted Trial is rerun, labelled as an infrastructure retry, and never counted as a failure.
- [ ] Benchmark mode shows the pause and its reset time.
- [ ] Optional budget: once spent cost exceeds it, no new Trials start, running ones finish, and the verdict covers completed Trials and says why it stopped.
- [ ] A Stop button does the same.
- [ ] Engine tests cover a limit pause and resume under a fake clock, the budget being exceeded, and Stop.
