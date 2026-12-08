# 01: Tracer bullet: a Context Bound declared in the Workflow file, run on an API Provider

**What to build:** A Designer can declare a **Context Bound** in a Workflow file, see it in Builder mode, and run it. In a straight-line bound A→B on an **API Provider**, B continues from everything A read, did and said, instead of starting from A's **Output** alone. See the spec (`../spec.md`) and ADR 0010.

Start with a small prefactor, with no change in behaviour: a host can start a session from earlier messages, and the engine keeps each Step's own part of the transcript as the Step runs. Then:

- The Workflow schema gains an optional `contextBounds: [{ id, name?, steps: [stepId, ...] }]`. A Workflow without it parses and runs exactly as today.
- Validation refuses: a bound with fewer than two Steps; a bound naming an unknown Step; a Step in more than one bound; a bound whose Steps aren't connected by Transitions between them.
- A Step reached from a Step of the same bound starts from the bound's transcript, then gets one message marking the start of this Step. That message holds its instruction, its Required Skills, its list of Available Skills, and Outputs it reads from Steps outside the bound. Outputs produced inside the bound and the Workspace Context are not repeated.
- A Step in a bound is offered only its own tools, whatever the transcript shows earlier Steps calling.
- A Step's Turns and Turn limit count only its own Turns.
- Builder mode draws each bound as a dashed-border box around its Steps, with its name if it has one. The box follows the Steps as they move and is display only in this ticket.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Hosts can start a session from earlier messages, and the engine keeps each Step's own part of the transcript. Existing tests still pass unchanged.
- [ ] `contextBounds` parses, survives a save and reload unchanged, and a Workflow without it behaves as before.
- [ ] Each of the four shape errors is reported by Workflow validation, in Builder mode and when starting a Run.
- [ ] Through the engine with scripted chat models: B's model receives A's transcript, then a start-of-Step message with B's instruction and skills. Inside-bound Outputs aren't repeated, outside Outputs still arrive, and the Workspace Context isn't repeated.
- [ ] B is offered only its own tools.
- [ ] B's measured Turns and its Turn limit ignore A's Turns.
- [ ] Builder mode shows the dashed box around the bound's Steps and follows them when they move.
- [ ] The README, the Guide's know-how and the v1 spec's statement that a Step sees only upstream Outputs are updated to match, and the know-how test passes.
- [ ] `npm run check` passes.
