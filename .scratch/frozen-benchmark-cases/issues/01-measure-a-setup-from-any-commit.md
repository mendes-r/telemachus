# 01: Measure a Setup from any commit

**What to build:** In the Measure wizard of **Benchmark mode**, the **Designer** picks where the **Setup** comes from: the working copy, as today, or a chosen commit, read without a checkout. Two readings with the same content give the same **Setup** hash. A **Setup** from a commit is stored as its commit id; one from the working copy is written into git as a tree under `refs/telemachus/setups/<hash>`, so identical skills are stored once and the per-**Benchmark Run** copy of the files goes. The **Benchmark Run** report names the commit, and the stored **Setup** still opens from the report. See the spec's "Setup from a commit" decision and ADR 0019's Storage section.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The Measure wizard offers working copy or a commit; a commit is chosen without changing the working copy, index or `HEAD`
- [ ] A **Setup** read from a commit and one read from a working copy with identical content have the same hash
- [ ] A **Setup** from a commit is stored as the commit id; a working-copy **Setup** as a git tree under `refs/telemachus/setups/<hash>`; no copy of its files is written under `.telemachus/`
- [ ] The **Trials** of a **Benchmark Run** from a commit are given that commit's Workflow file, declared skills and **Model Profiles**
- [ ] The report and the Benchmark Runs band label a commit **Setup** with its commit; opening the stored **Setup** reads it from the commit or tree
- [ ] Engine tests through `openEngine` and the benchmark fixture; server and UI tests for the new choice
- [ ] `docs/benchmarks.md` and `guide-know-how.md` updated; `npm run check` and `npm run test:e2e` pass
