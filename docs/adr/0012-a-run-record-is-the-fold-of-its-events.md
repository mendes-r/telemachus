# A Run record is the fold of its events

[ADR 0005](0005-json-run-records-sqlite-checkpoints.md) keeps each Run as one JSON record holding both its events and fields such as its status, pause, Outputs and measurements. Those fields used to be set by hand in several places while the same changes were also announced as events, and Run mode worked the state out again from the events with its own rules: where a pause came from was read from the order of two events, the pending approvals were computed twice, and a test existed only to check that the two derivations agreed. They had already drifted: a looped Step's measurements differed between the record and the Run view.

So every change to a Run is an event, and the record's derived fields (status, error, pause, Outputs, measurements, approvals, Operator Questions, answering, Step spans) are the fold of its events by one pure function, `runState` in `src/engine/run-state.ts`. The engine writes them only through it, and Run mode reads the same fold. A pause is one `run-paused` event that says its kind (approval, limit, out of attempts) and what it waits on, including where approving leads; an approval decision carries its time.

## Considered Options

- **Keep setting fields by hand and test that Run mode agrees**: no change, but every new kind of state is a third place to keep in step, and the cross-check only catches the cases someone thought to test.
- **Store only the events and derive everything on read**: one less copy, but the Run list and Performance would fold every Run's events on every read, and a record would no longer be readable on its own by hand (ADR 0005).

## Consequences

- The derived fields are still saved in the record, as a cache: refolding a saved record changes nothing. A test setup checks this on every save in the test suite.
- Timestamps and facts about the process (`startedAt`, `finishedAt`, `pid`, the trace, the branch and worktree, `discarded`) are not state of the Run's progress and stay set directly.
- The events a visit starts, stops, waits or goes on with carry their time too (`at`), given when the event is kept. The Run's timeline is worked out from them, not saved. In records saved before this they have none, and no timeline is shown.
- So do the events of Turns and tool calls, so that a Step's time can be split into the model's, each tool's and the Operator's. A `tool-call` is kept when the call ends, so it also carries when it started (`startedAt`), and calls that overlap each keep their own times. A call the Run is cancelled under is kept then, as failed. `skill-loaded` and `skill-refused` carry `at` too: they stand for the call that asked for the skill. A Turn ends when the attempt's next one starts; only the last has an end of its own, `turn-ended`. Where a Provider announces a Turn only at the model's first words (Claude Code), the session's start and the wait for the attempt's first Turn come before that `turn` and are inside no Turn. The state and the timeline don't use these times. Records saved before this don't have them, and never get them.
- Records saved before this are read as saved. Their measurements are recomputed from their `step-measured` events, and a missing approval time is taken from their `approvals`. The fold also reads the earlier pause shape (an `approval-requested` before an untyped `run-paused`), so an old paused Run can still be resumed.
- The `run-finished` of a Run that Telemachus stopped during carries `foundStopped`: its `at` is when Telemachus was started again and found it so, not when the Run stopped. In records saved before this only the wording of its error says so, and it is still read there.
