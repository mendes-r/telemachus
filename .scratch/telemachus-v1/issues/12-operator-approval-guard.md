# 12: Operator-approval Guard

**What to build:** A Transition can carry an Operator-approval Guard. When the Run reaches it, the Run pauses and the UI shows a pending approval with the Step's Output. The Operator approves to continue, or rejects with a comment, which sends the Run back into the Step with the comment as feedback (counting as an attempt). Paused Runs are checkpointed and survive a restart of Telemachus. The Operator can also cancel any running or paused Run.

**Blocked by:** 11: Output-schema Guard and retries

**Status:** ready-for-agent

- [ ] Reaching an approval Guard pauses the Run and shows a pending approval in the UI
- [ ] Approving continues along the Transition
- [ ] Rejecting with a comment retries the Step with the comment as feedback and counts as an attempt
- [ ] A paused Run can be resumed after Telemachus restarts
- [ ] The Operator can cancel a running or paused Run
- [ ] Approvals, rejections and comments are stored with the Run
- [ ] Engine tests include restarting the engine while a Run is paused
