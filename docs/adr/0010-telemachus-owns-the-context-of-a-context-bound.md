# Telemachus owns the context of a Context Bound

A **Context Bound** lets connected Steps share one model context instead of each starting from nothing but upstream Outputs. Telemachus, not the Provider, owns that context: the bound's transcript is stored with the Run, and each Step in the bound starts from it. Resuming the Provider's own session (Claude Code, Copilot) is only an optimisation, used when the next Step has the same Provider and model, so the model need not re-read what it already holds; otherwise the stored transcript is sent again. This reverses the "no persisted session" lockdown of ADR 0006 only for Steps in a bound: a host session may now outlive a Step, but it is never the source of truth.

## Considered Options

- **The Provider's session owns the context** (keep it open across Steps): an approval or subscription-limit pause re-runs the Step's node from its start, and a restart loses everything, which is the gap ADR 0007 names. API Providers have no session to keep, and the context could not be inspected, measured or trimmed by Telemachus.
- **Pass a summary between Steps**: cheaper, but that is an Output by another name, written by a model rather than declared.

## Consequences

- All Steps of one bound use the same Provider; validation refuses a bound that mixes them, because one host's transcript (tool calls, results) cannot be replayed faithfully into another. A change of model within the Provider is allowed and warned about in Builder mode: that Step re-reads the whole context.
- The next Step's instruction, skills and Available Skills arrive as a new message in the shared context; its tools are only its own, whatever the transcript shows earlier Steps calling. Outputs produced inside the bound are not delivered again; Outputs read from outside it still are.
- A retry (failed Guard, Operator rejection, resume after a pause) restarts from the context the Step inherited, plus the feedback; a failed attempt's own Turns never reach later Steps. A loop back to a Step in the same bound continues the context; entering the bound from outside starts a fresh one, unless the bound has a Kept Context ([ADR 0023](0023-a-kept-context-outlives-the-visit.md)).
- Operator Answers reach later Steps of the bound through the shared context, their images included while the Run is unfinished.
- An Answer's images are never saved (ADR 0007), so a session that may hold one is kept and resumed only where the host says that what it keeps never reaches the disk (`keepsInMemory`). Copilot's sessions have their files in Telemachus's memory, so they are resumed as any other. Claude Code writes the sessions it keeps to disk: there, in a bound, a Step that may ask and may be answered with images replays the transcript in a session of its own, and so does every later Step for which the context holds an image. The Step right after one that may ask replays too, image or not. A session is also left for the transcript when an image in it is refused in a way the host can't recover from, or its model turns out not to see. Trials are answered in text only and are unaffected.
- A bound can outgrow the model's context window. A Provider that compacts its own context may do so, and each compaction is recorded in the Run; one that cannot fails the Run.
- A Required Skill already loaded earlier in the bound is not loaded again, unless it changed since (possible in a Draft Run).
- Input tokens are measured per Step, split into inherited and own, so adding or removing a bound shows up when Workflow Versions are compared. A Step's Turn limit and measured Turns count only its own Turns.
- The transcript lives with the Run record under the git-ignored `.telemachus/runs/` (ADR 0005), holds tool results, file contents included, and is deleted with the Run.
