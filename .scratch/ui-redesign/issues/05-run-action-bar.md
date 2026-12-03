# 05: Run action bar

**What to build:** The selected **Run** gets the same floating action bar as Builder mode, showing what the Run needs from the **Operator** next:
- **Cancel Run** while the Run is in progress;
- a comment field with **Approve** and **Reject** pills while it waits at an approval **Guard**, with Reject disabled until there's a comment;
- **Discard branch** once the Run has finished.

These actions are removed from the body of the Run view.

**Blocked by:** 03: Builder action bar; 04: Run mode dock

**Status:** done

- [ ] The bar shows Cancel Run during a Run, Approve/Reject with a comment while waiting for approval, and Discard branch when finished
- [ ] Reject is disabled until a comment is written
- [ ] The Output awaiting approval stays visible in the Run view while deciding
- [ ] The Run view body no longer holds these actions
- [ ] The smoke test for approving a Run is updated to the bar (no new cases), and `npm run check` passes
