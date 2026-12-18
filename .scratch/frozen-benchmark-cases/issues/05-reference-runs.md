# 05: Reference Runs: flag, grade, freeze

**What to build:** **Run mode**'s start sheet has a Reference Run switch that reveals the criteria: the **Grader** kind and its fields. The **Run** goes on as an ordinary **Run**. When it ends, succeeded or failed, it is graded against its own worktree. A freeze dialog shows the grade and the **Grader**'s reasoning, lets the **Designer** edit the criteria and give a **Calibration Label**, then Freeze or Discard. Freezing writes the case file (start commit, **Run Inputs**, **Grader**, reference grade and reasoning, **Calibration Label**, reference measurements, **Operator Questions** and **Answers**) to `telemachus/benchmarks` and the refs `refs/telemachus/cases/<id>/start` and `/result`. **Reference Runs** waiting to be frozen or discarded are listed. The **Simulated Operator**'s brief gains the **Reference Run**'s questions and **Answers**. Ordinary **Runs** are never graded. The hand-written case form goes.

**Blocked by:** 03, 04

**Status:** ready-for-agent

- [ ] A **Run**, a **Draft Run** included, can be started as a **Reference Run** with criteria; nothing the **Run**'s model receives differs from an ordinary **Run**
- [ ] A finished **Reference Run**, succeeded or failed, is graded; an ordinary **Run** never is
- [ ] Freeze writes one case to the **Workflow**'s **Benchmark** and the two refs; Discard writes nothing and removes the flag
- [ ] **Reference Runs** waiting for the **Designer** are listed
- [ ] A **Trial** of a frozen case gets a **Simulated Operator** briefed with the **Reference Run**'s questions and **Answers**
- [ ] The case's hash covers start commit, **Run Inputs** and **Grader** only
- [ ] The hand-written case form and its endpoints are gone
- [ ] Engine, server, UI and e2e tests; `guide-know-how.md` and its test `SECTIONS` updated; README and `docs/benchmarks.md` describe Reference Runs; `npm run check` and `npm run test:e2e` pass
