# 04: Benchmarks live on `telemachus/benchmarks`, one per Workflow

**What to build:** A store module keeps **Benchmarks** on the orphan branch `telemachus/benchmarks`, writing with git's plumbing and never touching the working copy, the index, `HEAD` or any other branch. Each **Workflow** has at most one **Benchmark**: a folder with its settings, one file per case, hidden **Grader** files, and one summary per **Benchmark Run**. Its **Run Inputs** are the **Workflow**'s. **Benchmark mode**'s bands follow the open **Workflow**. Until ticket 05 lands, the existing case form keeps working and writes to the branch, so the feature stays usable. Removed: **Starting Files**, legacy two-sided **Benchmark Runs**, the `.telemachus/benchmarks`, `.telemachus/benchmark-runs` and `.telemachus/benchmark-results` folders and their handling, and this repository's own copies of them (`best-benchmark`, Benchmark Run `0bed261c…`). No migration. See ADR 0019.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Saving settings, a case or a **Benchmark Run** summary is one commit on `telemachus/benchmarks`; the working copy, index, `HEAD` and every other branch are unchanged
- [ ] A **Workflow**'s **Benchmark** is found by its **Workflow**; it has no name or input declaration of its own
- [ ] **Benchmark mode** shows the open **Workflow**'s **Benchmark**, cases and **Benchmark Runs**
- [ ] **Starting Files**, legacy two-sided records and the old `.telemachus/` folders are gone from code, UI, tests and this repository
- [ ] Measuring and comparing work end to end with cases stored on the branch
- [ ] ADR 0018's superseded parts folded in; README and `docs/benchmarks.md` say where **Benchmarks** are kept; `guide-know-how.md` updated
- [ ] `npm run check` and `npm run test:e2e` pass
