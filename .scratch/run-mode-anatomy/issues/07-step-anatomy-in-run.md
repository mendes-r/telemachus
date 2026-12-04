# 07: Step anatomy in a Run

**What to build:** Spec "Run, Step selected" item 3 and "Engine: Skill details". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 06

**Status:** resolved

- [x] Skills marked loaded, not loaded or refused; Tools with call count and refusals
- [x] A new Run records description and Skill Script names of each skill its Steps declare
- [x] Run mode takes 'has scripts' from the record; older Runs show no marker and say 'skill details not recorded'
- [x] Without a Run, and in Builder mode, the marker comes from the Inventory
- [x] Engine test: recorded details don't change when the skill does

## Comments

- `RunRecord.skills` (`{ description, scripts }` by name) is set at start from the skills `preflight` read, and not rewritten on resume. Absent means an older Run; `{}` means no Step declares a skill.
- The marks are worked out in `ui/run/anatomy-marks.ts`. A skill or Tool the Visit asked for but the Step doesn't declare gets its own row, which is where refusals show. `run_script` is left out of Tools.
- Without a Step (Workflow unreadable, 09) `StepAnatomy` lists only what the Visit used; this replaces the old "Skills loaded" list.
- `WorkflowCanvas` takes `scripted`; Run mode passes it from the record whenever a Run is open.
- e2e has a fixture Workflow, "Skilled".
