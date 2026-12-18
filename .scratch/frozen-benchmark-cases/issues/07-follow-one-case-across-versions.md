# 07: Follow one case across versions

**What to build:** In **Benchmark mode** the **Designer** opens a case and sees what its **Reference Run** did and measured, labelled as a reference, beside every **Benchmark Run**'s **Trials** on that case. The **Designer** can edit a case's criteria, knowing earlier **Benchmark Runs** are then excluded from **Comparisons** on it, or remove the case. A case whose **Run Inputs** no longer fit the **Setup** being measured is listed as excluded from that **Benchmark Run**. A **Benchmark** follows its **Workflow** through a rename; deleting a **Workflow** asks whether to keep its **Benchmark**.

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] Per-case view with the reference numbers and each **Benchmark Run**'s **Trials**; the reference numbers never enter a **Verdict**
- [ ] Editing criteria changes the case hash and excludes earlier **Benchmark Runs** from pairing on that case
- [ ] Removing a case removes it from the branch and from later **Benchmark Runs**
- [ ] A case whose **Run Inputs** do not fit the **Setup** is listed as excluded, not dropped
- [ ] Renaming a **Workflow** keeps its **Benchmark**; deleting one asks whether to keep it
- [ ] Engine, server, UI tests; `guide-know-how.md` updated; `npm run check` and `npm run test:e2e` pass
