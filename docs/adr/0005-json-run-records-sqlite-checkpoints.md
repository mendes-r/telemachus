# Run records are JSON files; only LangGraph checkpoints live in SQLite

> Amended by [ADR 0012](0012-a-run-record-is-the-fold-of-its-events.md): a record's status, pause, Outputs and measurements are the fold of its events.

The spec first described the Run store as a single SQLite database. We split it: each Run record (Workflow Version or Draft flag, Inputs, status, Outputs, approvals and comments, per-Step measurements, Eval scores, events) is one JSON file at `.telemachus/runs/<id>.json`, written atomically (write to a uniquely named temp file, then rename). LangGraph checkpoints stay in SQLite at `.telemachus/runs/checkpoints.sqlite`, because the checkpointer library provides and owns that schema. The directory is git-ignored by a `.gitignore` inside it.

## Context

- Run records are read whole and listed newest first; the Performance screen aggregates over them in memory. Nothing in v1 needs ad hoc queries across Runs.
- One file per Run keeps records inspectable and deletable by hand, in the spirit of ADR 0002 (no lock-in, Workspace files stay readable), and avoids a schema and migrations for data whose shape is still moving.
- Atomic rename means a reader never sees a half-written record, and each Run is written by one process, so no cross-record transactions are needed.
- Checkpoints are an opaque blob store managed by `@langchain/langgraph-checkpoint-sqlite`; writing our own would only add risk.

## Consequences

- Listing Runs reads every record file. This is fine for hundreds of Runs; if history grows past that, moving records into SQLite is a change confined to `RunStore`, whose interface (`save`, `get`, `list`) would not change.
- Run metadata and checkpoints are not updated in one transaction. A crash between them can leave a checkpoint without a final record or the reverse; a Run is only offered for resume when its record says it is paused, and finishing a Run deletes its checkpoint thread after the record is saved.
- Tests assert on Run records through the engine, never on file layout or the SQLite schema.
