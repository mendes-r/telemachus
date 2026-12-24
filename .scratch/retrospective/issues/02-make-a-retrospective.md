# 02: Make and keep a Retrospective of a finished Run

**What to build:** The engine and server side of [the spec](../spec.md): the summary of a Run, the shipped instructions, the read-only tools, the checked findings, and starting, following, cancelling, listing and deleting Retrospectives. Reuse `runTurns`, as the Guide and judges do.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Works for a succeeded, failed, cancelled, Draft and Reference Run; refused for a Trial and for a Run that is not finished
- [ ] The summary stays small for a Run with a 779 KB tool result, which can be read in parts by event
- [ ] It can read, list and search Workspace files; it can't write or run anything, or read `.env` files, by any path or link
- [ ] Costs are worked out by Telemachus; findings with missing or unknown events are dropped; at most five, in the spec's order
- [ ] A report with no findings is kept as one
- [ ] A Run without Turn and tool call times gets one that says so
- [ ] One at a time per Run; cancelling, failing or reaching the Turn limit saves nothing and gives the reason
- [ ] Kept git-ignored outside `.telemachus/runs/`, earlier ones kept, all deleted with the Run
- [ ] The Run's record, figures and Performance are unchanged by it
- [ ] The shipped instructions are in the built package
- [ ] `npm run check` passes
