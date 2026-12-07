# 01: Remove VersionBadge and inputs from Run history entries

**What to build:** In Run mode, each Run history entry currently displays the Workflow name, timestamp/status on one line, then below it shows the VersionBadge ("Draft" or commit hash) and the Run's input parameters as JSON. Remove this second line entirely, leaving only the Workflow name, timestamp, and status visible. The Run state (Draft, running, succeeded, failed) will still be communicated through visual styling (color and icon on the entry itself).

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] The `<small>` element containing VersionBadge and inputs JSON is removed from the History component in `src/ui/run-mode.tsx`
- [x] All existing tests for the Run history UI pass with the updated structure
- [x] Visual styling (color and icon) still communicates Run state clearly
- [x] The UI renders cleanly without the removed line

