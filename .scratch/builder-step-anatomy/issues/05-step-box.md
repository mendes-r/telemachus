# 05: The Step box on the canvas shows its anatomy

**What to build:** Spec section "Step box on the canvas". Run mode's read-only graph uses the same box. Read [docs/specs/0002-builder-step-anatomy.md](../../../docs/specs/0002-builder-step-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 03

**Status:** resolved

- [x] Name and model together at the top
- [x] Skills and Tools as small labelled chips; long lists collapse to "+N"; empty rows hidden
- [x] A skill chip with Skill Scripts carries a small marker
- [x] In Builder mode, clicking a chip row opens that part of the panel, by mouse or keyboard
- [x] Run mode graph still works with its Step statuses

## Comments

- `step-box.ts` (pure) holds what a box shows (`skillChips`, `toolChips`) and `autoLayout`, moved out of `canvas.tsx`. `autoLayout` now stacks a column by an upper estimate of each box height, so tall boxes do not overlap; the gap can look generous when chips share a line.
- A row shows three chips and then "+N". The "+N" chip carries the script marker if any hidden skill has Skill Scripts. Hidden names, and Always loaded / On demand, are in tooltips only.
- A chip row is a button only on the editable canvas. It selects the Step, opens the panel and focuses the Skills or Tools part. An empty row is hidden, so it offers no way to that part; selecting the Step does.
- The script marker comes from the current Inventory, also on a Run graph, so it says what has scripts now rather than at the time of the Run.
- Positions saved in a file were chosen for the old boxes and are not changed.
