# A resumed Run continues with the Workflow it started with

A Run paused at an approval Guard may be resumed long after its Workflow file has been edited. It continues with the Workflow it started with, read back from its Workflow Version, or from the snapshot kept for a Draft Run, never with the file as it is now. Otherwise one Run mixes two Workflows while its record, graph and Performance figures name only the first.

## Considered Options

- **Continue with the current file**: lets an edit repair a waiting Run, but the Run no longer has one Workflow Version, and a removed or renamed Step can break it.

## Consequences

- To use an edited Workflow, the Operator starts a new Run.
- This covers the Workflow only. Skills, AGENTS.md and MCP configurations are Resources read in place ([ADR 0002](0002-read-resources-in-place.md)) and are read as they are at the time of resuming.
