# 04: Run mode dock

**What to build:** **Run mode** uses the same dock as Builder mode, with three bands:
- **Start Run**: pick a Workflow and fill in its **Run Inputs**.
- **Runs**: pending approvals pinned at the top, Run history below.
- **Performance**: today's Performance screen (Runs, Workflow Versions, approval Guards). It opens to about half the window.

The selected **Run** fills the centre. Starting a Run selects it and collapses the dock. When Runs wait at an approval **Guard**, a badge with their count appears on the Runs band and on the Run side of the mode toggle, so a Designer sees it from Builder mode too.

**Blocked by:** 02: Right-hand dock in Builder mode

**Status:** done

- [ ] Run mode shows Start Run, Runs and Performance bands with the same one-open-at-a-time rules as Builder mode
- [ ] Performance opens to about half the window; the others to about 360px
- [ ] Starting a Run shows it in the centre and collapses the dock
- [ ] Pending approvals are pinned above Run history in the Runs band
- [ ] A pending-approval badge with an accessible label (for example "2 pending approvals") shows on the Runs band and on the mode toggle, in both modes
- [ ] The smoke test for the mode toggle is updated to the new layout (no new cases), and `npm run check` passes
