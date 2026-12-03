# 04: Cancel a Run that is paused but not waiting for approval

**What to build:** A **Run** can pause without a pending approval: a **Step** out of attempts with `onExhausted: pause`. Approve and Reject are refused for it (`not-awaiting-approval`), so the **Operator** could do nothing and the Run was stuck. The Run view now offers **Cancel Run** for any pause that has nothing to approve; the engine already cancelled a paused **Run**.

While doing this, the Run model's idea of what is pending was fixed: "pending" was the latest approval request anywhere in the Run, so a pause for running out of attempts in a Run that had been approved earlier showed a stale "Pending approval" with Approve controls. Pending is now only the Output announced directly before the pause.

**Blocked by:** none

**Status:** resolved

- [x] A paused Run with no pending approval offers Cancel Run
- [x] An earlier approval no longer makes a later pause look like one
- [x] Tests replay both event sequences through `reduceRun`, and check the reducer against the engine's own record for a Run paused by an exhausted Step, then cancelled
- [x] An e2e case pauses a Run by exhausting attempts and cancels it

## Comments

Resuming such a Run (retry the Step, or continue past it) would be a new feature and needs its own design. Cancel is all the Operator can do for now.
