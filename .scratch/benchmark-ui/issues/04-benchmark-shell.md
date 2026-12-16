# 04: Benchmark mode shell

**What to build:** Order the toggle Builder, Benchmark, Run and update the sliding thumb. Give Benchmark mode its own palette: GitHub dark dimmed with a purple accent, contrast checked to WCAG AA. Hold one Workflow selection in `App` shared by all modes, with the shared Workflows band. Show the open Workflow's read-only canvas with its name top left, as in Run mode, and an empty state when no Workflow is open. Remove the per-side Workflow dropdowns.

**Acceptance criteria:**
- [x] Switching Workflow in any mode switches it in all
- [x] Benchmark mode opens with no Workflow and says to open one in Builder mode
- [x] Palette contrast passes AA
- [x] `test/ui/guide-know-how.test.ts` still passes

**Blocked by:** none

**Status:** resolved
