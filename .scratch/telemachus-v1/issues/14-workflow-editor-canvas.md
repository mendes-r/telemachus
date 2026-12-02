# 14: Workflow editor: canvas

**What to build:** In Builder mode, the Designer can create, open and delete Workflows. On a React Flow canvas they add Steps and connect them with Transitions (including branches and loops), and edit each Step's instruction and model. Saving writes the declarative Workflow file, which stays the single source of truth. Edits made to the file by hand appear in the editor. Validation problems appear on the canvas next to the Step or Transition concerned. In Run mode the same canvas is read-only.

**Blocked by:** 05: Sequences and Output visibility; 13: Workflow validation

**Status:** resolved

- [x] Workflows can be created, opened and deleted from Builder mode
- [x] Steps and Transitions can be added, connected and removed on the canvas
- [x] A Step's instruction and model can be edited
- [x] Saving produces a readable Workflow file; loading and saving an unchanged Workflow doesn't change the file
- [x] Hand edits to the file appear in the open editor
- [x] Validation problems are shown on the canvas; invalid Workflows can be saved
- [x] The canvas is read-only in Run mode

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
