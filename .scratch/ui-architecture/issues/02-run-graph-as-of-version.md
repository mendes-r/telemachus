# 02: Show a Run's Workflow as of its Workflow Version

**What to build:** The Run view draws the Workflow as it is in the Workspace now, found by `workflowId`. If the file was edited after the **Run**, the graph can show Steps the **Run** never had. A **Workflow Version** is the committed state a **Run** used, so the view should draw that. A **Draft Run** has no **Workflow Version**; for it, the file as it was at start can't be recovered unless the **Run** records it.

Needs a new engine call that reads a Workflow file at a commit (the **Run** record already keeps `workflowVersion`), and a decision for **Draft Runs**: snapshot the Workflow into the Run record at start, or keep drawing the current file with a notice.

**Blocked by:** none

**Status:** open

- [ ] The engine can return a Workflow as of a **Workflow Version**
- [ ] The Run view draws that Workflow for a **Run** with a **Workflow Version**
- [ ] A **Draft Run** has a defined behaviour, covered by a test
- [ ] If the file changed since, the view says so rather than drawing it silently
- [ ] A **Run** whose Workflow was deleted still shows its graph

## Comments

`findRunWorkflow()` in `src/ui/run-model.ts` is the one place that picks the Workflow, so the UI change is confined to it and `useRun`. A client-side "changed since" flag was rejected: `WorkflowEntry` carries no version, and adding one would mean a `git status` and `git log` per Workflow on every list and every live push.
