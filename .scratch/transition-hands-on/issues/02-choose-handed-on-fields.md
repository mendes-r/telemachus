# 02: The Designer chooses the fields in Handed on, and the Operator sees them marked

**What to build:** **Handed on** in the Transition settings becomes a tick box per **Output Field** when the source **Step** branches. The pending approval marks the fields that will be handed on.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] With no selection every field is ticked; the deciding field can be unticked like any other
- [ ] Ticking every field again removes `handsOn` from the file
- [ ] With nothing ticked, a warning **Notice** (such as "review hands nothing on to publish.") shows in the messages sign and under **Handed on** until fixed; saving and running still work
- [ ] Renaming a field keeps its selection. Deleting it takes it out of every selection, and deleting the last one selected leaves an empty selection, not everything
- [ ] A field added to the Step starts ticked on every Transition out of it, those with a selection included
- [ ] With one Transition out of the Step, or both Steps in one Context Bound, there are no tick boxes and **Handed on** says why everything is available; a selection in the file is kept
- [ ] The pending approval shows the whole Output and says which fields go on to the next Step
- [ ] `guide-know-how.md` describes the choice, the warning, and that a selected field must be filled in when its Transition is taken
- [ ] `npm run check` and `npm run test:e2e` pass
