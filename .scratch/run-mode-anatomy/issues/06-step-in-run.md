# 06: A Step in this Run

**What to build:** Spec "Run, Step selected" (except the skill and Tool markings) and "A Step being redone" under "Step box and graph". Read [docs/specs/0003-run-mode-anatomy.md](../../../docs/specs/0003-run-mode-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 02, 03

**Status:** resolved

- [x] Name, status, Visit chooser (latest first) when more than one
- [x] Output or error; live model text while running
- [x] Anatomy: model and instruction, skills and Tools, read-only
- [x] Closed sections Attempts (rejected Output and reason), Tool calls, Model text, Cost and time, Evals; all scoped to the chosen Visit
- [x] Unvisited Step shows anatomy and 'Not visited'; with no Run a selected Step shows anatomy read-only
- [x] A Step being redone after a rejection reads as running
- [x] Smoke test selects a Step and a Visit

## Comments

- `ui/run/step-anatomy.tsx` is the read-only anatomy, shared by `step-preview` (no Run) and `run-step`. 07 adds the loaded / refused marks, Tool call counts and "has scripts" there. It has none of them yet.
- `run-step` still lists "Skills loaded" for the chosen Visit; 07 replaces it with the marks. `runDetails(model, step, visit)` gives `skillsLoaded` and `toolCalls` per Visit; `skill-refused` events are not surfaced yet.
- `stepVisits(events)` (`src/engine/attempts.ts`) is the one reading of Visits: `reduceRun`, `rejectedOutputs` and `runDetails` all use it, so older records missing a `step-started` show every Visit. Such a Visit's recorded figures are cumulative and are shown less the earlier one's.
- A rejected Output leaves its Visit in `reduceRun`, so a redone Step reads as running.
- The chooser reads 1, 2, 3 with the latest chosen first. `selection.visit` unset means the latest Visit, followed as the Run goes.
- The Step panel's "Approvals" list is gone: rejections are in Attempts, an approval shows under the Output. The rest belongs to Transitions (08).
- Fixed: the canvas and the Run actions bar had the same React key, which left a second graph behind on New Run.
- e2e has a looping fixture Workflow, "Looped".
- After merging 08: its Visit counts come from `reduceRun`, so they are now right on older records too (its comment saying otherwise is out of date).
