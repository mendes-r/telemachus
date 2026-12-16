# 02: Stored Benchmark Runs and Comparisons

**What to build:** A **Benchmark Run** measures one **Setup** and is stored under `.telemachus/benchmark-results/<workflow>/` as a small summary (hash, **Benchmark**, per-case pass rates, cost, date), with the heavy **Trial** detail kept local. A **Comparison** of two stored **Benchmark Runs** gives the **Verdict** with **Margin** and **Guardrails** chosen then, is stored with them, pairs only **Cases** and **Graders** with matching hashes, lists the rest as excluded and says can't tell when too few pairs remain. Update ADR-linked code paths away from two-sided runs.

**Acceptance criteria:**
- [x] A **Setup** is measured once and compared with any other later
- [x] A re-comparison with other values keeps the earlier **Comparison** visible
- [x] Changed **Cases** are excluded and listed
- [x] Results never reach a **Trial repository**

**Blocked by:** 01

**Status:** resolved
