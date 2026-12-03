# 02: Right-hand dock in Builder mode

**What to build:** In **Builder mode** the canvas fills the content area, and its panels live in a dock on the right as two thin bands, **Inventory** and **Details**. Clicking a band expands its panel and collapses the other. At most one is open, and both can be collapsed. Clicking an open panel's header or pressing Esc collapses it and returns focus to its band. An open panel pushes the canvas narrower rather than covering it. Details shows the Workflow's settings, or the selected Step's or Transition's settings, switching the same way the panel does today. Selecting a **Step** or **Transition** opens Details. Clicking empty canvas keeps Details open and switches it to the Workflow's settings. The canvas uses the accent colour for the selected Step and for Transition lines. Steps with validation problems get the status red outline and a warning icon, and the full problems list sits at the top of Details. The dock is built as one reusable component (bands with id, label, icon, optional badge, open width; open band owned by the parent) so Run mode can reuse it.

**Blocked by:** 01: Theme tokens and app shell

**Status:** done

- [ ] Collapsed bands are about 40px wide and show an icon and a vertical label
- [ ] Bands are buttons with an accessible name and `aria-expanded`
- [ ] Opening one band collapses the other; both can be collapsed; open panels are about 360px wide with no drag-resize
- [ ] Esc collapses the open panel and returns focus to its band
- [ ] An open panel pushes the canvas narrower and never covers it
- [ ] Selecting a Step or Transition opens Details with its settings; clicking empty canvas shows the Workflow's settings
- [ ] Problem Steps show a red outline and a warning icon; the problems list is at the top of Details
- [ ] The existing smoke tests (selectors updated only if needed) and `npm run check` pass
