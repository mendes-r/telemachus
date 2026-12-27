# 01: Workflow file and validation

**What to build:** The Workflow file can say that several Transitions are taken, and validation finds every shape that could not run. Nothing runs in parallel yet.

`routeFor` in `output-fields.ts` returns one Step and becomes a list. `branchProblems` in `validation.ts` holds the "exactly one" rule. The shape rules belong in a pure module beside `bound-shape.ts`, which also tells the engine and the editor what the paths and the Joining Step are.

**Blocked by:** nothing

**Status:** open

- [ ] The `choices` field type is read, checked, given to the model as a JSON Schema and can decide.
- [ ] One pure function returns the Parallel Paths and the Joining Step of a starting Step; validation uses it.
- [ ] Each of the six rules in the spec has its own message, naming the Steps concerned, and a test.
- [ ] `handsOn` applies on every Step with several Transitions, and a needed field is asked for whenever its Transition is taken.
- [ ] A Workflow that starts paths is refused as not supported yet, unless the test option is set.
- [ ] Every Workflow that was valid before is still valid and means the same.
