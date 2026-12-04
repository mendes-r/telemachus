# 10: Builder Run Inputs

**What to build:** Spec "Builder mode". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 03

**Status:** resolved

- [x] Run Inputs fold into one closed section summarised by their names; opens itself on a validation problem
- [x] The 36px sideways shift between modes is gone

## Comments

- `WorkflowPanel` is a `Section`; `runInputsSection` (`form-state.ts`) gives its summary and problem flag. Schema problems outside Steps now carry `field` (the top-level key), so a typed one (empty input name) is found. Duplicate or malformed names are found by the server, so after saving.
- The section is keyed by Workflow, so opening another starts it closed.
- The 36px shift was already removed by 03; the existing smoke tests for the mode switch and canvas controls staying put pass, so nothing changed for it.
