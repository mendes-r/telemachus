# Context Bounds: Steps that share one model context

Status: built (tickets 01-08 resolved); see "As built" at the end for where it differs from what was first planned

## Problem Statement

Every **Step** of a **Run** starts from nothing. It is given the **Workspace Context**, its own instruction and skills, the **Run Inputs** if it is the first Step, and the **Outputs** of the Steps that lead to it: plain text, and nothing else. Everything an earlier Step read, tried, learned and was told by the **Operator** is gone unless it squeezed it into its **Output**.

A **Designer** who splits one piece of work into several Steps, so that the graph enforces its order (plan, then implement, then check), pays for that enforcement twice. The later Steps have to rediscover what the earlier ones already knew: they re-read the same files, reload the same skills and lose the Operator's **Answers**, while the earlier Steps have to write long, lossy **Outputs** to make up for it. When every Step uses the same model, this is pure waste: the model already read all of it a moment ago.

## Solution

A **Context Bound** is a connected set of two or more **Steps** of a **Workflow** that share one model context. Each Step in it continues from everything the earlier Steps in it read, did and were told. The graph still decides: each Step still has its own instruction, its own tools, its own **Output** and **Guards**. The bound decides only what a Step remembers.

In **Builder mode**, the Designer selects two or more connected Steps and chooses **Share context**. A dashed-border box is drawn around them, and follows them as they move. A Step can be in only one bound. When the next Step in a bound uses the same **Provider** and model, it continues without re-reading anything. When it uses a different model, Builder mode warns that it will re-read the whole context. A bound that mixes Providers is refused.

In **Run mode**, the same box is drawn on the Run graph. The **Run panel** says which Step's context each Step continues, and measurement shows how much of each Step's input it inherited.

Telemachus owns the shared context: it stores the bound's transcript with the Run, so pauses, resumes and retries keep working, and resuming the Provider's own session is only a saving (ADR 0010).

## User Stories

### Designing a bound

1. As a Designer, I want to select two or more Steps on the canvas and choose **Share context**, so that they share one model context.
2. As a Designer, I want the Steps of a bound shown inside a dashed-border box, so that I can see at a glance which Steps share context.
3. As a Designer, I want the box to follow its Steps when I move them, so that I never have to lay it out by hand.
4. As a Designer, I want to give a bound an optional name shown on the box, so that I can say what the shared context is for.
5. As a Designer, I want to click the box to select the bound, so that I can rename or delete it.
6. As a Designer, I want deleting a bound to leave its Steps and Transitions untouched, so that removing shared context never changes the graph.
7. As a Designer, I want the Step panel to show which bound a Step is in and let me remove it from the bound, so that I can change membership without redrawing the box.
8. As a Designer, I want **Share context** disabled with a reason when my selection isn't connected by Transitions, so that I understand why it can't be a bound.
9. As a Designer, I want **Share context** disabled with a reason when a selected Step is already in another bound, so that a Step never belongs to two bounds.
10. As a Designer, I want **Share context** disabled with a reason when I've selected fewer than two Steps, so that a bound is never a single Step.
11. As a Designer, I want a bound that mixes Providers to fail validation with a clear message, so that I don't build something that can't run.
12. As a Designer, I want a warning on a Step whose model differs from the previous Step in its bound, saying it will re-read the whole context, so that I can see the cost of mixing models.
13. As a Designer, I want no warning when consecutive Steps of a bound use the same Provider and model, so that warnings stay meaningful.
14. As a Designer, I want a Transition that enters a bound from a Step outside it marked "Starts a fresh context", so that I know a branch skipping the start of the bound doesn't inherit anything.
15. As a Designer, I want deleting a Step or Transition that disconnects a bound to split it into its connected pieces, and to remove any piece left with one Step, so that my edit isn't blocked.
16. As a Designer, I want to be told when an edit split or removed a bound, so that the change isn't silent.
17. As a Designer, I want bounds saved in the Workflow file and committed with it, so that they're part of the **Workflow Version** and Runs stay comparable.
18. As a Designer, I want the box's position derived from its Steps, not stored, so that the Workflow file stays small and never disagrees with the layout.
19. As a Designer, I want a Workflow without bounds to keep running exactly as it does today, so that existing Workflows are unaffected.
20. As a Designer, I want the **Guide** to know about Context Bounds, so that it can tell me how to create one and what it does.

### What a Step in a bound receives

21. As a Designer, I want a Step in a bound to receive the whole transcript of the earlier Steps in it, including their tool calls and results, so that it doesn't redo their work.
22. As a Designer, I want each Step's instruction, Required Skills and Available Skills to arrive as a new message marked as the start of that Step, so that the model knows the task has moved on.
23. As a Designer, I want a Step in a bound to have only its own tools, whatever earlier Steps used, so that the Step's declaration still decides what it can do.
24. As a Designer, I want a Step to be unable to load an earlier Step's Available Skill unless it declares it too, so that skill access stays declared per Step.
25. As a Designer, I want a Required Skill that an earlier Step in the bound already loaded not to be loaded again, so that the context doesn't grow for nothing.
26. As a Designer, I want a Required Skill loaded again if it changed since an earlier Step loaded it, so that a Draft Run uses the skill as it is now.
27. As a Designer, I want Outputs produced inside the bound not delivered a second time, so that the context holds them only once.
28. As a Designer, I want Outputs of Steps outside the bound still delivered as today, so that the bound doesn't cut a Step off from the rest of the graph.
29. As a Designer, I want each Step in a bound still to declare an Output and pass its Guards, so that the graph keeps deciding and a Step can leave the bound later without breaking.
30. As a Designer, I want the Workspace Context not repeated at each Step of a bound, so that the context doesn't hold it twice.

### Operator Questions and Answers

31. As an Operator, I want an Answer I gave to one Step to be known by the later Steps of its bound, so that I'm not asked the same thing again.
32. As an Operator, I want my Answers still never to reach Steps outside the bound except through an Output, so that what I said stays where the Designer intended.
33. As a Designer, I want a Step in a bound that may not ask to still be unable to ask, even though earlier Steps asked, so that asking stays a per-Step capability.

### Retries, loops and entry

34. As a Designer, I want a retry after a failed Guard to restart from the context the Step inherited plus the feedback, so that a failed attempt never leaks into later Steps.
35. As an Operator, I want a retry after I reject an approval to restart the same way, so that my rejection is the feedback and the rejected attempt is gone.
36. As an Operator, I want a Run resumed after an approval pause or a subscription limit to keep the bound's context, so that pausing never loses work.
37. As an Operator, I want a Run resumed after Telemachus restarts to keep the bound's context, so that a restart is no worse than a pause.
38. As a Designer, I want a loop back to a Step in the same bound to continue the growing context, so that "revise with what you learned" works.
39. As a Designer, I want to leave a Step out of the bound when I want a loop to revisit it fresh, so that I choose between memory and a clean slate.
40. As a Designer, I want entering a bound from outside to start a fresh context at the entry Step, so that what happened outside the bound isn't silently inherited.
41. As a Designer, I want a bound with a branch inside it to continue the context along whichever path the Run takes, so that branches work inside bounds.

### Providers and models

42. As a Designer, I want consecutive Steps with the same Subscription Provider and model to continue the Provider's own session, so that the model doesn't re-read what it holds.
43. As a Designer, I want consecutive Steps with the same API Provider and model to continue from the stored transcript, so that bounds work on every Provider.
44. As a Designer, I want a model change within a bound to replay the whole transcript to the new model, so that mixing models still works, at the cost the warning described.
45. As an Operator, I want a bound whose context outgrows the model to be compacted by the Provider when it can, so that long bounds still finish.
46. As an Operator, I want each compaction recorded in the Run panel, so that I know when the model lost detail.
47. As an Operator, I want a Run to fail with a clear reason when the context outgrows the model and the Provider can't compact, so that it doesn't fail mysteriously.

### Run mode and measurement

48. As an Operator, I want the dashed box drawn on the Run graph too, so that I understand why a later Step already knows something.
49. As an Operator, I want the Run panel to show each Step's own part only, with "Continues the context of Step A", so that the panel doesn't repeat the transcript at every Step.
50. As a Designer, I want each Step's input tokens split into inherited and own, so that I can see what the shared context costs or saves.
51. As a Designer, I want a Step's Turn limit and measured Turns to count only its own Turns, so that joining a bound doesn't eat into a Step's limit.
52. As a Designer, I want adding or removing a bound to show up in Performance between Workflow Versions, so that I can judge whether it helped. (As built: Performance shows each Version's inherited and own input tokens; it does not flag that a bound was added or removed between Versions.)
53. As a Designer, I want an Eval to judge only a Step's own part, so that scores stay comparable whether or not the Step is in a bound. (As built: the judge is sent the Step's instruction and Output only.)
54. As an Operator, I want the bound's transcript kept with the Run and deleted with the Run, so that I can get rid of it in one place. (As built: it is not shown anywhere, and a finished Run has no transcript to inspect; see "As built".)
55. As an Operator, I want the transcript stored only in the git-ignored Run records, so that file contents it holds never end up committed.

## Implementation Decisions

- **Glossary and ADR.** **Context Bound** is in the glossary; **Operator Question** now lets Answers reach the later Steps of a bound. ADR 0010 records that Telemachus owns the context and that a Provider session is only a saving; ADR 0007 was narrowed to match. Implementation follows these, using the glossary's terms in code, UI text and docs.
- **Workflow schema.** A Workflow gains an optional list of bounds, each with an id, an optional name and the ids of its Steps: `contextBounds: [{ id, name?, steps: [stepId, ...] }]`. Steps carry no bound field. The box's geometry is derived from the Steps' layout and is not stored. A Workflow with no bounds parses and runs as today.
- **Validation** (in the engine's existing Workflow validation, so Builder mode, saving and starting a Run all agree):
  - error: a bound with fewer than two Steps; a Step id that doesn't exist; a Step in more than one bound; a bound whose Steps aren't connected by Transitions between them; Steps of one bound using different Providers;
  - warning: a Step whose model differs from that of a Step leading to it inside the bound;
  - information shown on the canvas: a Transition from outside a bound into a Step of it starts a fresh context.
- **Who owns the context.** The engine keeps, per bound and per Run, the transcript of the Steps' own parts in run order. It lives in the LangGraph checkpointer, in the git-ignored Run store, and is deleted with the Run. It survives pauses, resumes and restarts as the rest of the Run's state does. Provider sessions are never the source of truth.
- **Starting a Step in a bound.** If the Step is reached from a Step of the same bound, its opening messages are the stored transcript followed by one message marking the start of this Step, with its instruction, any Required Skill not already loaded unchanged, its Available Skills, and Outputs from Steps outside the bound that it reads. Outputs from inside the bound and the Workspace Context are not repeated. If the Step is reached from outside the bound (or is the Run's first Step), it starts fresh, as today, and its part begins the transcript.
- **Tools** offered are always only the current Step's, including whether it may ask the Operator; the transcript may show earlier Steps calling tools the current Step doesn't have.
- **Retries** (failed Guard, Operator rejection, resume after a pause) restart from the transcript the Step inherited, plus the feedback; the failed attempt's own part is dropped from the transcript. **Revisits** through a loop inside the bound continue the transcript; the visit's own attempts, spend and Answers reset as today, but the earlier visit stays in the context.
- **Host seam.** The session request gains a way to start a session from prior messages (the transcript) and, for Subscription Providers, to resume a session the host kept from the previous Step of the bound. Hosts report a session handle and any compaction as events, in the spirit of ADR 0008: the engine decides when to resume and when to replay. Resuming is attempted only when the previous Step in the bound used the same Provider and model; any failure to resume falls back to replay. Hosts drop the "no persisted session" and delete-on-close lockdown only for Steps in a bound, and only until the bound's last Step closes or the Run ends.
- **API Providers** always replay the transcript as messages; they keep no session.
- **Compaction.** A Provider that compacts its own context may do so; the engine records each compaction in the Run record. A Provider that can't compact and overflows fails the Run with a reason naming the bound.
- **Measurement.** Each Step's Measure splits input tokens into inherited and own; inherited is an estimate (see "As built"). Turns and the Turn limit count only own Turns. An Eval's judge receives the Step's instruction and Output only.
- **Builder mode.** The canvas draws each bound as a dashed-border box around its Steps, behind them, with its name as a label; the box is selectable to rename or delete. A **Share context** action on a multi-Step selection creates a bound, disabled with the reason when the selection breaks a shape rule. The Step panel shows the Step's bound and offers removal. The Workflow document model splits a bound into connected pieces when a Step or Transition is deleted, removes pieces of one Step, and reports what it changed.
- **Run mode.** The Run graph draws the same boxes. The Run panel shows each Step's own part only, with "Continues the context of Step <id>", and shows compactions.
- **Docs.** The README (Providers section, if what a Step receives is described), the Guide's know-how (new labels and the bound's behaviour), and the v1 spec's statement that a Step sees only upstream Outputs are updated in the same change as the behaviour they describe.
- **Delivery,** as tickets under this folder: (1) schema, validation and Builder mode; (2) engine replay for every Provider: this alone delivers the feature; (3) the session-resume saving for Claude Code and Copilot; (4) Run mode and measurement.

## Testing Decisions

- A good test drives Telemachus through its public seams and asserts on what is observable there: the messages a model received, the Run record, validation results, the Workflow document, the screen. It never asserts on how the transcript is stored or on internal state.
- **Engine, through `openEngine`** (prior art: branches and loops, Guard retries, Operator Questions, measurements, interrupted Runs, subscription limits, Workflow validation tests):
  - with scripted chat models: B receives A's transcript and a start-of-Step message; no inside-bound Output is repeated; outside Outputs still arrive; a retry doesn't contain the failed attempt; a loop continues the context; entering from outside starts fresh; Answers reach later Steps of the bound and not Steps outside it; a Step gets only its own tools; an unchanged Required Skill isn't loaded twice; Turns and the Turn limit count own Turns; tokens are split; an Eval sees only the Step's own part; a resumed paused Run keeps the context;
  - with the fake hosts (fake Claude query, fake Copilot, the fake host): same Provider and model asks the host to resume its session; a different model replays; a failed resume falls back to replay; compaction is recorded; an overflow without compaction fails the Run;
  - validation: each error and warning above, and an unchanged result for Workflows without bounds.
- **UI Workflow document** (prior art: Workflow document and round-trip tests): creating, renaming and deleting a bound; splitting on Step or Transition deletion and reporting it; `contextBounds` surviving save and reload unchanged.
- **Playwright** (prior art: the existing e2e specs): select Steps, choose **Share context**, see the dashed box, move a Step and see the box follow, see the box on the Run graph.
- **Guide know-how test** already fails if new Builder labels aren't documented.
- Real-service behaviour of session resume is checked only by the opt-in smoke tests, run by the user when they choose.

## Out of Scope

- Bounds that mix Providers, or translating a transcript between Providers.
- Summaries or hand-over notes written between Steps in place of the transcript.
- A Step belonging to more than one bound, or nested bounds.
- Parallel Steps sharing a context (the graph runs one Step at a time).
- Trimming or editing a bound's transcript by the Designer or Operator.
- Sharing context across Runs.
- Operator interjection into a shared context.

## Further Notes

- Neither Subscription Provider adapter has yet run against the real service (fakes only); session resume in particular must be confirmed with the smoke tests before it is relied on.
- Answers inside a bound reach later Steps; Designers who ask the Operator for something sensitive should keep that Step outside a bound.

## As built

Where the result differs from, or is less certain than, the text above. Checked against scripted models and fake hosts only.

- **Where the transcript is.** In the LangGraph checkpointer in the git-ignored Run store, deleted with the Run. Nothing shows it, and a finished Run has no transcript to inspect. The Run panel shows each Step's own part, as before.
- **Evals.** The judge is sent the Step's instruction and Output only, not the inherited context or the Step's own transcript.
- **Inherited tokens are an estimate.** The size the previous Step's last model call ended at, times this Step's Turns, capped at the input tokens the Step was billed. The model reads the inherited context on every call, whether the transcript was sent again or a kept session was resumed. It is too high if the Provider compacts during the Step, and inexact after a replay as rendered text or a model change.
- **Subscription Providers.** Their hosts replay the transcript as rendered text ahead of the Step's first message, not as structured messages. When Provider and model match, the Step resumes the session kept by the previous Step (ticket 06); a resume that fails before the model is called falls back to replay. Not confirmed against the real services: that Claude Code's `resume` continues the session, that Copilot's `resumeSession` accepts the same configuration as `createSession`, and whether resuming avoids paying for the earlier context again. The list is in `docs/subscription-providers.md`.
- **Leftover sessions.** A kept session is deleted when the bound ends, when a Step can't continue it, and when the Run finishes, fails, is cancelled or pauses. A session left by a crash or a closed engine is not tracked and is not deleted. A Run resumed after a pause replays, because the sessions went with the pause.
- **Performance between Versions.** It shows the inherited and own input-token split per Version. It does not mark that a bound was added or removed between two Versions.
- **Run Inputs.** Only the Workflow's first Step is given them, and not again when a loop continues its bound's context.
