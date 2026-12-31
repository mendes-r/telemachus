# 01: Parallel Steps

**What to build:** Let **Steps** run at the same time. A **Step** with several incoming **Transitions** can either wait for all of them or not, and that choice is made on the **Transition**, not on the **Step**.

Needs its own design session first. Today a **Step** with several outgoing **Transitions** picks exactly one, and the v1 spec leaves parallel Steps out. Open questions include:

- when a **Step** starts all its next **Steps** instead of picking one;
- two **Steps** editing the same files in one **Run**'s worktree;
- several approvals or **Operator Questions** waiting at once.

**Status:** future

Design: [spec](../spec.md), [ADR 0024](../../../docs/adr/0024-steps-run-in-parallel-in-rounds.md).
