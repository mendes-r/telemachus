# 01: Streamline Step settings

**What to build:** Fewer things for a **Designer** to set on each **Step**.

**Status:** resolved

- [x] **Evals** are removed completely. Old keys in a Workflow file are ignored.
- [x] "Outputs read by name" is removed: a **Step** is given the latest **Output** of every **Step** with a **Transition** into it.
- [x] Maximum attempts and maximum Turns are set once per **Workflow**; each **Step** gets its own count.
- [x] A **Step** out of attempts pauses the **Run**, and Resume gives it a fresh set.
- [x] An **Operator**'s rejection doesn't count as an attempt.
- [x] Reaching the Turn limit still fails the **Run**.

Parallel **Steps** are [a later ticket](../../parallel-steps/issues/01-parallel-steps.md).
