# Telemachus v1: enforced Workflows for AI Workspaces

> **Changed since v1.** Evals were removed. A Step is given the latest Output of every Step with a Transition into it, with no "reads" setting. Maximum attempts and maximum Turns are set once per Workflow; a Step out of attempts always pauses the Run, which can be resumed, and an Operator's rejection doesn't count as an attempt. The text below is the spec as first written.

## Problem Statement

Teams that keep AI Resources in git (AGENTS.md, skills and MCP server configs) describe their workflows in Markdown: "first write a plan, then implement only what the plan says, then review". The model reads those instructions and usually follows them, but nothing makes it: the model itself decides what happens next. It can skip a stage, act outside its remit, or claim work is done when it isn't. Better instructions don't fix this. As long as a model chooses the next stage, the order is a suggestion, and the more a team depends on a workflow, the more costly that non-determinism becomes.

Earlier attempts to fix this failed on conventions. VS Code, Copilot CLI, Claude Code, Cursor and IntelliJ all store Resources differently, and tools that tried to own or sync every format never caught up. Teams also don't want a tool that takes over their Workspace: the Resources must keep working in their IDEs with or without it.

Finally, there is no way to tell whether a workflow is actually performing: what a Run costs, how long it takes, how often a stage has to be retried, or whether the quality of each stage improves or worsens when the workflow changes.

## Solution

Telemachus is a local web app, started from inside a Workspace, that adds enforced **Workflows** to it without taking ownership of anything already there.

Its core idea: **the graph decides, the model works.** Telemachus, not a model, runs the Workflow graph: it starts each Step, checks its Guards and takes the next Transition. Inside a Step, a model works with only the instruction, skills, tools and files the Step gives it. A Step is not a sub-agent: no model starts, briefs or judges another, and none chooses the next Step. The graph runs on LangGraph, used only as a durable state machine whose checkpoints and interrupts let a Run pause for the Operator, survive a restart and resume where it stopped (ADR 0001).

- It **reads Resources in place**: AGENTS.md, skills and MCP configs from every location the common hosts use. It shows them as one **Inventory** and flags conflicts. It never moves or rewrites them.
- In **Builder mode**, a **Designer** draws a **Workflow** on a canvas: **Steps** joined by **Transitions**. Each Step declares its instruction, model, **Required Skills** and **Available Skills**, MCP tools, the file paths it may touch, its **Outputs**, and its **Evals**. The Workflow is saved as a declarative file under `.telemachus`, next to the Resources, and is versioned with git like everything else.
- In **Run mode**, an **Operator** starts a **Run** by filling in the Workflow's **Run Inputs**. Telemachus executes the Run itself. The order of Steps is fixed by the graph, so the model cannot skip or invent a Step. Each Step sees only its own Resources plus the **Workspace Context**, and only the Outputs of the Steps that lead to it, unless it shares a **Context Bound** with an earlier Step, in which case it also continues what that Step read, did and said (ADR 0010). Optional **Guards** (an Output schema, or Operator approval) must hold before a Transition is taken. A failed Guard sends the Step back with feedback.
- Each Run works on its own git branch, isolated from the Operator's working copy. When it completes, the Operator reviews the diff and merges it with their normal git workflow. Telemachus never merges or pushes.
- The **Performance** screen shows cost, latency, retries and Eval scores per Run and per **Workflow Version**, so the effect of changing a Workflow can be measured.

## User Stories

### Starting up and Inventory

1. As a Designer, I want to start Telemachus from inside my Workspace with a single command, so that I don't have to install or configure a separate application.
2. As a Designer, I want Telemachus to open in my browser on localhost, so that it works next to whichever IDE I use.
3. As a Designer, I want Telemachus to find every AGENTS.md in my Workspace, so that I can see the Workspace Context my Steps will receive.
4. As a Designer, I want Telemachus to find skills in every known skills location (for example `.github/skills`, `.claude/skills` and `.agents/skills`), so that I don't have to move them to suit Telemachus.
5. As a Designer, I want Telemachus to find MCP server configs in every known location (for example `.vscode/mcp.json`, `.mcp.json` and `.cursor/mcp.json`), so that my existing servers are available to Steps.
6. As a Designer, I want to see all found Resources in one Inventory, grouped by kind, so that I understand what my Workspace contains.
7. As a Designer, I want each Resource in the Inventory to show where it was found, so that I can trace it back to its file.
8. As a Designer, I want to see a skill's name, description and contents in the Inventory, so that I can decide which Steps should use it.
9. As a Designer, I want to see each MCP server's tools in the Inventory, so that I can choose which tools a Step may call.
10. As a Designer, I want the Inventory to flag when the same skill or MCP server name is defined differently in two locations, so that I resolve the conflict myself instead of Telemachus guessing.
11. As a Designer, I want MCP servers whose config uses syntax Telemachus can't resolve (such as VS Code input variables) to be marked "needs setup", so that I know why they're unavailable.
12. As a Designer, I want the Inventory to refresh when Resource files change on disk, so that edits made in my IDE appear without restarting.
13. As a Designer, I want Telemachus never to modify, move or regenerate my Resources, so that my Workspace keeps working in my IDEs without Telemachus.
14. As a Designer, I want removing `.telemachus` to leave my Workspace exactly as it would be without Telemachus, so that adopting it carries no lock-in.

### Builder mode: creating and editing Workflows

15. As a Designer, I want a toggle between Builder mode and Run mode, so that designing and running Workflows don't clutter each other.
16. As a Designer, I want to see a list of the Workflows in my Workspace, so that I can open, create or remove one.
17. As a Designer, I want to create a new Workflow on an empty canvas, so that I can design it visually.
18. As a Designer, I want to add Steps to the canvas and connect them with Transitions, so that the order of the Workflow is explicit.
19. As a Designer, I want to set a Step's instruction in a side panel, so that each Step has a focused job.
20. As a Designer, I want to choose the model for each Step, so that I can use cheaper models for simple Steps and stronger ones for hard Steps.
21. As a Designer, I want to choose a Step's Required Skills from the Inventory, so that they're loaded before the Step begins.
22. As a Designer, I want to choose a Step's Available Skills from the Inventory, so that the model can load them only when it needs them.
23. As a Designer, I want skills I haven't declared for a Step to be impossible to load in that Step, so that a Step can't drift into another Step's job.
24. As a Designer, I want to choose which MCP tools a Step may call, so that a Step can only act within its remit.
25. As a Designer, I want to enable built-in file and shell tools per Step, read-only by default, so that writing and running commands are explicit grants.
26. As a Designer, I want to limit a Step's file access to declared path patterns, so that, for example, an implementation Step can't edit files outside the source tree.
27. As a Designer, I want to declare a Step's Outputs as text or JSON with a schema, so that the next Step receives a well-defined hand-off.
28. As a Designer, I want a Step to see only the Outputs of the Steps whose Transitions lead directly to it, so that data flows only where I've drawn it. (A Step that shares a **Context Bound** with an earlier Step also continues that Step's transcript: ADR 0010.)
29. As a Designer, I want to explicitly declare that a Step reads an earlier Step's Output by name, so that non-adjacent data flow is visible in the Workflow and never implicit.
30. As a Designer, I want to declare the Workflow's Run Inputs (name, type, description), so that every Run starts from the same structured information.
31. As a Designer, I want only the first Step to receive the Run Inputs, so that data-flow rules apply from the start.
32. As a Designer, I want to give a Step several outgoing Transitions, so that the Workflow can branch (for example, review either sends work back or completes it).
33. As a Designer, I want the model to choose a branch only from the Transitions I declared, so that it can decide which way to go without being able to invent one.
34. As a Designer, I want to draw a Transition back to an earlier Step, so that the Workflow can loop (for example, implement → review → implement).
35. As a Designer, I want to add an Output-schema Guard to a Transition, so that the next Step only starts when the previous Output is valid.
36. As a Designer, I want to add an Operator-approval Guard to a Transition, so that a human must approve before the Run continues.
37. As a Designer, I want to set the maximum number of attempts per Step, so that a Step that keeps failing its Guard doesn't loop forever.
38. As a Designer, I want to choose whether a Step that runs out of attempts fails the Run or pauses for the Operator, so that I control how failure is handled.
39. As a Designer, I want to attach Evals to a Step (including a model acting as judge with a rubric), so that each Step's quality is scored.
40. As a Designer, I want Evals never to affect which Transition is taken, so that scoring can't bring back non-determinism.
41. As a Designer, I want my Workflow saved as a readable declarative file under `.telemachus`, so that it can be reviewed in pull requests and versioned with git.
42. As a Designer, I want changes I make to the Workflow file by hand to appear in the editor, so that the file stays the single source of truth.
43. As a Designer, I want saving to check that every referenced skill and MCP tool exists in the Inventory, so that broken references are caught before a Run.
44. As a Designer, I want saving to check that every Step can be reached from the start, so that I don't leave dead Steps behind.
45. As a Designer, I want saving to check that every loop has an exit, so that a Workflow can't be built to run forever.
46. As a Designer, I want an invalid Workflow to still be saveable but not runnable, with each problem shown on the canvas, so that I can save work in progress.
47. As a Designer, I want the Workspace Context (AGENTS.md) to be given to every Step automatically, so that shared conventions apply everywhere without being repeated.

### Run mode: running Workflows

48. As an Operator, I want to see the Workflows I can run, so that I can pick the right one.
49. As an Operator, I want Workflows to be read-only in Run mode, so that I can't change a Workflow by accident while running it.
50. As an Operator, I want to fill in a form generated from the Workflow's Run Inputs, so that I know exactly what the Run needs.
51. As an Operator, I want to start a Run and watch it move through its Steps live, so that I know where it is.
52. As an Operator, I want to see each Step's model activity, tool calls and Output as it happens, so that I understand what the Run is doing.
53. As an Operator, I want the Run to follow only the declared Transitions, so that I can trust the order without supervising every Step.
54. As an Operator, I want a Run to pause at an approval Guard and notify me in the UI, so that I can review before it continues.
55. As an Operator, I want to approve a pending Transition, so that the Run continues.
56. As an Operator, I want to reject a pending Transition with a comment, so that the Step is redone with my feedback.
57. As an Operator, I want a Step whose Output fails its schema to be retried automatically with the validation errors as feedback, so that facts, not more prose, correct the model.
58. As an Operator, I want to see how many attempts each Step took, so that I can spot Steps that struggle.
59. As an Operator, I want a Run that exhausts a Step's attempts to fail or pause, as the Workflow says, so that it never loops forever.
60. As an Operator, I want to cancel a running Run, so that I can stop one going in the wrong direction.
61. As an Operator, I want each Run to work in its own git worktree and branch, so that it never touches my working copy and several Runs can run at once.
62. As an Operator, I want a completed Run to leave its branch with a diff view in the UI, so that I can review its changes.
63. As an Operator, I want Telemachus never to merge or push, so that I bring the changes in through my normal git or pull-request process.
64. As an Operator, I want to throw away a failed or unwanted Run's branch from the UI, so that failed attempts cost nothing to clean up.
65. As an Operator, I want Runs to survive a restart of Telemachus and resume where they paused, so that waiting for my approval doesn't depend on keeping a process alive.
66. As an Operator, I want to see a history of past Runs with their status, Inputs and Workflow Version, so that I can find and compare earlier work.
67. As an Operator, I want only the MCP servers a Run actually uses to be started, so that Runs are fast and don't start unrelated processes.
68. As an Operator, I want model provider keys and MCP secrets to come from my environment or `.env`, never from `.telemachus`, so that secrets aren't committed to git.
69. As an Operator, I want to use the model providers I already have (Anthropic by default; OpenAI, Azure OpenAI or a local Ollama), so that I'm not tied to one vendor.
70. As an Operator, I want a clear message when a model provider key is missing, so that I can fix setup before a Run fails halfway.
71. As an Operator, I want the shell tool to require a POSIX shell and to tell me clearly when one isn't available (for example on Windows without Git Bash or WSL), so that Workflows behave the same on every machine.

### Draft Runs and Workflow Versions

72. As a Designer, I want to run a Workflow that has uncommitted changes, so that I can try out an edit straight away.
73. As a Designer, I want such a Run to be marked as a Draft Run, so that it's clearly separate from Runs of a committed Workflow Version.
74. As a Designer, I want Draft Runs left out of performance comparisons, so that experiments don't skew the numbers.
75. As a Designer, I want every non-draft Run to record the git commit of the Workflow file it used, so that results are tied to an exact Workflow Version.

### Performance

76. As a Designer, I want to see each Run's total cost, token usage and duration, so that I know what a Workflow costs to operate.
77. As a Designer, I want to see cost, tokens, latency and attempts per Step, so that I can find the expensive or unreliable Steps.
78. As a Designer, I want to see Eval scores per Step and per Run, so that I can judge quality, not just cost.
79. As a Designer, I want to compare these figures across Workflow Versions, so that I can tell whether a change to the Workflow improved it.
80. As a Designer, I want to see how often each approval Guard was rejected, so that I can find Steps that need a better instruction or better skills.
81. As a Designer, I want the Performance screen to work with no telemetry backend running, so that measuring performance needs no extra infrastructure.
82. As a Designer, I want Runs to emit OpenTelemetry spans, so that I can send them to the observability backend of my choice.
83. As a Designer, I want to jump from a Run or Step in the Performance screen to its full trace in Langfuse when one is configured, so that I can dig into details.

## Implementation Decisions

### Architecture (see ADRs 0001–0004)

- Telemachus executes Workflows in its **own runtime** on LangGraph.js, rather than relying on IDE agents (ADR 0001). The whole product is TypeScript: engine, local server and UI.
- **Resources are read in place.** Only Workflows and runtime state live under `.telemachus` (ADR 0002).
- **Workflows are declarative YAML files** under `.telemachus/workflows/`. An interpreter builds a LangGraph `StateGraph` from them on every Run. No graph code is generated. Custom logic comes later as named plugin functions referenced from the YAML (ADR 0003).
- **Telemetry is OpenTelemetry GenAI spans**, with Langfuse as the default backend and no dependency on LangSmith (ADR 0004).
- The product is a single package, built from a checkout (it is not published to npm) and started from the Workspace root. It runs a local server and serves the UI on localhost.

### Modules

- **Engine.** The single deep module and the only test seam. It is opened on a Workspace directory, with a chat model factory injected. Every entry point (today the local server; later a CLI and an MCP entry point) is a thin adapter over it. Its public surface:
  - **Inventory:** scan the Workspace; list Resources with where each was found; list conflicts and Resources that need setup; watch for changes.
  - **Workflows:** list, load, validate, save and delete. Validation returns problems tied to Steps or Transitions.
  - **Runs:** start (with Run Inputs), cancel, approve or reject a pending Guard (with a comment), get state, list history, subscribe to a Run's live events, discard a Run's branch.
  - **Performance:** summary figures per Run, per Step and per Workflow Version.
- **Resource readers** (inside the engine). One small, read-only parser per known location and format, each producing the same Resource shape. Adding a host convention means adding a reader, nothing more.
- **Workflow schema** (inside the engine). A zod schema for the Workflow file, shared by the interpreter, the validator and the UI editor.
- **Graph interpreter** (inside the engine). Turns a valid Workflow into a LangGraph `StateGraph`:
  - Each Step becomes a node that runs an agent loop limited to that Step's declared tools and skills.
  - Each Transition becomes an edge. A Step with several outgoing Transitions becomes a conditional edge whose routing reads the Step's `next` field.
  - Guards are deterministic routing functions.
- **Step runner** (inside the engine). Builds a Step's context: the Workspace Context, Required Skills preloaded, a skill-loading tool that lists only Available Skills, only the declared MCP tools and built-in tools, the Outputs visible to the Step, and feedback from earlier failed attempts. It produces the Step's Output as structured output when a schema is declared.
- **Built-in tools** (inside the engine). Read, write, edit, search and shell, limited to the Run's worktree and the Step's path patterns. Read-only is the default; write and shell are explicit per-Step grants. Path limits are enforced in Telemachus's tool code. Shell requires a POSIX shell.
- **MCP host** (inside the engine). Starts only the MCP servers a Run's Steps use, resolves secrets from the environment or `.env`, and exposes to each Step only the tools it declared.
- **Run store** (inside the engine). Under `.telemachus/runs/`, git-ignored. Each Run record (Workflow Version or Draft flag, Inputs, status, Outputs, approvals and comments, per-Step summary figures: tokens, cost, latency, attempts, Eval scores) is one atomically written JSON file; LangGraph checkpoints are in SQLite. See [ADR 0005](../adr/0005-json-run-records-sqlite-checkpoints.md).
- **Workspace git** (inside the engine). Creates a worktree and a `telemachus/run-<id>` branch per Run, records the Workflow file's commit (or detects uncommitted changes and marks a Draft Run), produces diffs, and discards branches. It never merges or pushes.
- **Local server.** A thin HTTP plus streaming (SSE or WebSocket) adapter over the engine. No business logic.
- **UI.** React with React Flow. A Builder/Run toggle that changes only the view, not permissions:
  - Builder mode has the Inventory and the Workflow editor.
  - Run mode has the Run view and Performance.
  - Workflows are read-only in Run mode.

### Behaviour rules

- **Topology is the main enforcement.** A Run moves only along declared Transitions. Steps are never tools the model can call.
- **Output visibility.** A Step receives only the Outputs of its direct predecessors, plus any earlier Step Outputs it explicitly declares by name. Only the first Step receives the Run Inputs. A Step in a Context Bound also continues the transcript of the earlier Steps of its bound, and then receives only the Outputs from outside the bound (ADR 0010).
- **Branch selection.** When a Step has several outgoing Transitions, its structured output includes a `next` field. That field is limited to the target Steps of its declared Transitions.
- **Guards** are optional on any Transition. v1 has two types:
  - **Output schema:** the source Step's Output validates against its declared schema.
  - **Operator approval:** the Run pauses through a LangGraph interrupt and resumes on approve or reject.

  A model's claim of completion is never a Guard.

- **On a failed Guard** (a schema error or a rejection), the Run goes back into the same Step with the failure reason or the Operator's comment as feedback, up to the Step's maximum attempts (default 3). After that the Run fails or pauses for the Operator, as the Workflow declares.
- **Evals** run after a Step completes and record scores. They never influence routing.
- **No parallel Steps** in v1. Graph shapes allowed are sequences, conditional branches and loops.
- **Validation on save:** references resolve against the Inventory; every Step is reachable from the start; every loop has an exit; Run Inputs are well-formed; branching Steps have Output schemas that include `next`. An invalid Workflow can be saved but not run.
- **Workflow Version:** a non-draft Run records the commit of the Workflow file. A Run started with uncommitted Workflow changes is a Draft Run and is left out of performance comparisons.
- **Models:** each Step selects its provider and model through LangChain chat models. Anthropic is the default; OpenAI, Azure OpenAI and Ollama are supported. Keys come from the environment or `.env`.
- **Secrets** are never written under `.telemachus`.

## Testing Decisions

- **What makes a good test.** Tests exercise external behaviour through the engine's public surface and assert on what a Designer or Operator would observe: Inventory contents and conflicts, validation problems, Step order, which Outputs a Step saw, which tools it was offered, retries and their feedback, approval pauses and resumes, the resulting branch and diff, the working copy left untouched, and performance figures. Tests never reach into LangGraph internals, the interpreter's intermediate structures, or the SQLite schema.
- **One seam: the engine.** It is opened on real fixture Workspaces: temporary git repos on disk containing AGENTS.md files, skills in several known locations, MCP configs in several formats (including conflicting and unresolvable ones), and Workflow files.
- **Injected dependencies, not extra seams:**
  - **Chat model:** a scripted fake chat model (LangChain's fake chat models) stands in for providers. Runs are then deterministic and need no API keys, and tests can script misbehaviour, such as a model trying a tool it wasn't given, choosing an undeclared `next`, or producing an invalid Output.
  - **MCP servers:** tiny real stdio fixture servers, so starting servers and limiting tools per Step are tested for real.
- **Areas to cover:**
  - Resource discovery across every location and format.
  - Conflicts and "needs setup".
  - Each validation rule.
  - Topology enforcement.
  - Output visibility.
  - Branch limits.
  - Both Guard types with retries and exhaustion.
  - Approval pause, resume, and restarting the engine mid-pause.
  - Path limits and read-only defaults for built-in tools.
  - Worktree isolation and the never-merge/never-push guarantee.
  - Draft Run detection.
  - Performance summaries per Workflow Version.
- **UI.** The local server and UI stay thin adapters with no separate test layer. A few Playwright smoke tests will be added later: the Builder/Run toggle, editing and saving a Workflow, and approving a Run.
- **Prior art.** None. The repository is empty, so these tests set the pattern.

## Out of Scope

- Hooks as Resources (planned for later).
- Sub-agents as a mechanism, for good: a Step can't start one, and Telemachus never orchestrates with one. Reading a host's sub-agent definitions as a source for a Step's instruction and tools may come later.
- Containerised Runs and command Guards (for example "tests pass"). These are on the near-term roadmap, as the sandbox and as what command Guards need.
- A CLI, and starting Runs from an IDE through a Telemachus MCP server.
- Parallel Steps and fan-out.
- Generating, syncing or writing host-specific Resource files in any format.
- Merging or pushing Run branches, and creating pull requests.
- Accounts, roles enforced by permissions, sharing, and any hosted or multi-user server.
- Workflow templates and marketplaces.
- A dependency on LangSmith.
- Custom Guard or Step plugin functions (the YAML format leaves room for them, but v1 doesn't ship them).

## Further Notes

- The glossary (`GLOSSARY.md`) defines Workspace, Resource, Workspace Context, Workflow, Workflow Version, Step, Required Skill, Available Skill, Transition, Output, Guard, Eval, Run, Run Input, Draft Run, Designer and Operator. The UI and the code should use these terms exactly.
- Until containers exist, the filesystem is a side channel. A Step could read files another Step wrote, as far as its path patterns allow. Path patterns reduce this; containers will remove it.
- The product's promise is determinism. Every design choice should be checked against one question: can a model get past this by producing text? If it can, it isn't enforcement.
