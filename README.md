<div align="center">

<img src="docs/assets/telemachus-mark.svg" alt="" width="140">

# Telemachus

**Enforced Workflows for AI Workspaces.**<br>
The graph decides, the model works.

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
[![Node ≥ 22.12](https://img.shields.io/badge/node-%E2%89%A5%2022.12-339933.svg)](package.json)

[Try the demo](#try-the-demo) · [Use it on a Workspace](#use-it-on-a-real-workspace) · [Benchmark mode](#benchmark-mode) · [The Guide](#the-guide) · [Glossary](GLOSSARY.md) · [Spec](docs/specs)

</div>

---

You draw a Workflow as Steps joined by Transitions. Telemachus runs it as a fixed state machine on LangGraph, so the model cannot skip a Step, take a path you didn't draw, or get past a Guard by saying it is done.

It works on a Workspace you already have: a git repository holding `AGENTS.md`, skills and MCP servers. Telemachus reads them in place and keeps its own files under `.telemachus/`.

- **The graph decides.** Telemachus starts each Step and picks the next one. No model starts, briefs or judges another, so a Step is not a sub-agent.
- **Each Step is scoped.** An instruction, a model, and only the skills, MCP tools and files you gave it.
- **People stay in charge.** A Guard holds a Transition until an Operator approves the Output.
- **Every Run is isolated.** It works on its own git branch. Telemachus never merges or pushes a branch of yours.
- **Every Version is measured.** Cost, Turns and retries per Step, compared across Workflow Versions.

The demo Workflow drafts release notes, loops until review passes, and waits for your approval. Then it publishes them and records the release at the same time, in two Parallel Paths:

```mermaid
flowchart LR
    gather --> draft --> review
    review -- revise --> draft
    review -- "pass · Operator approval" --> publish --> announce
    review -- "pass · Operator approval" --> remember --> announce
```

## Try the demo

No API keys needed: a rule-based stand-in replaces the model, over a throwaway copy of a sample Workspace.

```sh
make demo
```

Open <http://localhost:4300> (`PORT=... make demo` to change it). Pick _Release notes_ in Builder mode, then start a Run in Run mode. [`demo/README.md`](demo/README.md) walks through it.

Requires Node 22.12 or newer, and Node 24 or newer for the sample MCP servers, which are fetched with `npx` on first use. Its Parallel Paths need git 2.38 or newer. A Model Profile can also use `claude-code`: a Step, the Guide or a Retrospective that picks it runs on your own Claude Code login, not the stand-in. On any other Provider the Guide and a Retrospective get only the stand-in, which says it can't really answer.

## Use it on a real Workspace

**1. Get Telemachus.** It needs Node 22.12 or newer. It is not published to npm, so build a checkout:

```sh
npm install && npm run build
```

**2. Prepare the Workspace.** It must be a git repository with at least one commit. Your `AGENTS.md`, skills and MCP configs are picked up where they are. A Run starts local MCP servers in its own worktree, so commit any script they name by a relative path.

**3. Set up your Providers.** A Step names a Model Profile: a name for one model of one Provider, such as `fast`. Add them in the settings view (the gear left of the mode switch, once Telemachus is running), where you also rename them and choose the default that new Steps get. They are kept in `.telemachus/model-profiles.yaml`, to commit with your Workflows.

| Provider       | Kind         | Needs                                                                                |
| -------------- | ------------ | ------------------------------------------------------------------------------------ |
| `anthropic`    | API          | `ANTHROPIC_API_KEY`                                                                  |
| `openai`       | API          | `OPENAI_API_KEY`                                                                     |
| `azure-openai` | API          | `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_API_INSTANCE_NAME`, `AZURE_OPENAI_API_VERSION` |
| `ollama`       | API (local)  | nothing, or `OLLAMA_BASE_URL`                                                        |
| `claude-code`  | Subscription | sign in once by running `claude`                                                     |
| `copilot`      | Subscription | `gh auth login`, or `copilot login`                                                  |

Every Provider, Subscription ones included, reads its values from three places, and the first that has one wins:

1. the shell you start Telemachus in;
2. this machine's Connections, in `~/.telemachus/settings.json`;
3. the Workspace's `.env`.

Keys and tokens go in the shell or `.env`. Connections hold only what is not secret, for every Workspace on this machine: `GH_HOST` (a Copilot business or enterprise sign-in), `OLLAMA_BASE_URL`, `AZURE_OPENAI_API_INSTANCE_NAME` and `AZURE_OPENAI_API_VERSION`. Set them under _Connections_ in the settings view, which also shows whether each Provider is ready and where its key was found.

Model lists are fetched on the server, so keys never reach the browser; `azure-openai` takes deployment names as free text, and OpenAI's list is unfiltered, so pick a chat model. Subscription Providers run only the model, with Telemachus's own tools, and ignore variables that would bill an API key, send requests elsewhere or change the model. Variables that choose the login still apply, `.env` included (`CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR`, `COPILOT_GITHUB_TOKEN`, `GH_HOST`), so check the `.env` of a repository you did not write. They are optional dependencies: a Workflow that needs a missing one says how to install it. Details, including the pickers' caching and the Refresh button, are in [Subscription Providers](docs/subscription-providers.md).

**4. Start it from inside the Workspace.**

```sh
cd /path/to/your/workspace
node /path/to/telemachus/dist/cli.js
```

It serves the UI on a free local port and opens your browser. You can pass the Workspace path instead of changing into it, and `--help` lists the options. Set `PORT` to fix the port, or `TELEMACHUS_NO_OPEN=1` to keep the browser closed. It refuses a folder that is not a git repository with a commit, and says why. From a checkout, `make run /path/to/your/workspace` builds and starts in one go (`make run REPO=...` if the path has spaces).

**5. Design a Workflow** in Builder mode. It is saved as `.telemachus/workflows/<name>.yaml` and versioned with git like the rest; the [sample Workflow](demo/workspace/.telemachus/workflows/release-notes.yaml) and its [Model Profiles](demo/workspace/.telemachus/model-profiles.yaml) show the format. Committing a change to the Workflow, any file in the folder of a skill its Steps declare, or a Model Profile they name makes a new Workflow Version. A Run with an uncommitted change to any of them is a Draft Run, left out of performance comparisons. Files that name a Provider and model on each Step still load, and are rewritten when you save them.

A Step starts from your `AGENTS.md`, its own instruction and skills, and the Outputs of the Steps that lead to it. To let connected Steps share one model context, select them and choose **Share context**. This draws a Context Bound, saved as `contextBounds`. All Steps of a bound must use the same Provider. Its transcript is kept with the Run, in the git-ignored Run store. See [ADR 0010](docs/adr/0010-telemachus-owns-the-context-of-a-context-bound.md) and [Context Bounds on a subscription Provider](docs/subscription-providers.md#context-bounds-resuming-a-kept-session). With **Keep context between Visits** on, a Step or a bound also remembers its earlier Visits when a loop comes back to it ([ADR 0023](docs/adr/0023-a-kept-context-outlives-the-visit.md)).

A Step can also start several Parallel Paths, such as a security and a style review, which run at the same time and meet at one Joining Step. When paths change files, each works in a git worktree of its own and Telemachus merges them into the Run's branch, which needs git 2.38 or newer. See ADRs [0024](docs/adr/0024-parallel-paths-start-at-one-step-and-meet-at-one-step.md) and [0025](docs/adr/0025-a-parallel-path-works-in-its-own-worktree.md).

**6. Run it** in Run mode: press the green triangle beside the Workflow's name and fill in any Run Inputs. The **Run details** band on the left shows a timeline of the Run and follows each Step; answer its questions (with images too, if the model can see them) and approve Outputs there. The Run works on `telemachus/run-<id>` in its own worktree under `.telemachus/worktrees`, and each of its Parallel Paths that may change files on `telemachus/run-<id>-path-<n>` until they join. When it finishes, review the diff under _Changes_ and merge the branch yourself.

**7. Ask why a Run went as it did.** In the **Retrospective** tab of a finished Run, a model you pick explains where its time and tokens went and proposes what to change. It changes nothing itself. What the Run read and wrote goes to that model's Provider, which bills it ([what is sent and kept](SECURITY.md#what-telemachus-can-reach)).

**8. Measure and compare** (early) in [Benchmark mode](#benchmark-mode): measure the Workflow as it is, change it, measure it again, and compare the two measurements.

To send traces to Langfuse over OpenTelemetry, set `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY`.

## Benchmark mode

Early. It measures a Workflow on fixed problems, and later tells you whether a changed one is really better. Each Workflow has one **Benchmark**: a set of fixed problems, each with the commit it starts from, its Run Inputs and a Grader that grades the result: a command, a check on an Output field, or a **Judge Grader**, which has a model (or a **Judge Panel** of three to five) grade it against what you wrote a good result is. Benchmark mode draws the open Workflow faded behind three bands, **Measurements**, **Benchmark Cases** and **Settings**; a band opens narrow and can take the full width, and a report always does. A Case is made by freezing a **Reference Run**: in Run mode, switch on **Reference Run** in the start sheet (or press **Start as Reference Run**), write what a good result is before the Run starts, and let it go on as any other Run; when it succeeds or fails it is graded, and **Freeze or discard…** in its Run view keeps it as a Case of that Workflow's Benchmark or lets it go. The **Benchmark Cases** band lists its Cases, how each is graded in one line (the first line of what a good result is, the command, or the Output field) and whether each is ready; a Case opens beside it with what its Reference Run did (a reference only, never part of a verdict), every Measurement's Trials on it across versions, and its criteria (changing them leaves earlier Measurements out of Comparisons on that Case) and a way to delete it; a Case whose Run Inputs a measured version can't be given is listed as left out of that Measurement, not dropped. The **Settings** band holds its judges, Simulated Operator and Trial Confinement; each Case keeps its own criteria, shown read-only in the frozen Reference Run's view. A Case takes the Workflow's own Run Inputs. A Benchmark is found by its Workflow's file name, so renaming the Workflow keeps it, and deleting a Workflow that has one asks whether to keep the Benchmark. **Measure**, the green circle beside the Workflow's name in Benchmark mode, opens one sheet: Trials per case and an optional budget, and it shows the Trials in all, the cost estimate, what of the Setup is not committed and the Grader check before you start. It starts a Measurement of that one Workflow as its files are now, committed or not (unsaved edits are saved first), or, with **Setup from**, as a chosen commit has them (read without a checkout); the Setup is kept in git, under `refs/telemachus/setups/` for the working copy, so it can be opened later. It runs K Trials on every problem, unattended, and gives how often each problem passed, what it cost and every Trial's result, but no verdict: a Measurement compares nothing. Its report says first which problems every Trial passed or failed, since those can't tell two Workflows apart. Builder mode notes the newest measurement beside the Workflow's name. The **Measurements** band lists the open Workflow's measurements, newest first (tagged draft when what was measured matches no commit), with the verdict of a Comparison between the two it compared; open one to read its report. **Delete** removes a finished Measurement and the Comparisons that use it, after asking; it keeps the Benchmark Cases and Calibration Labels, and is a local commit on the branch that only **Share** pushes. **Delete all Measurements** does so for every Measurement of the open Workflow at once. In a Comparison, **Show Workflows** splits the canvas into the two stored Setups, with their Steps that differ marked when both are the same Workflow, and pan and zoom move together.

- **Compare** is where the verdict comes from: **Compare with** between two Measurements, or **Compare…** under them for any two. Its sheet sets two stored Measurements of the same Benchmark side by side, a baseline and a candidate: the newest and the previous are preselected (**Compare with previous** on a report does the same), a switch adds other Workflows' results, and Advanced sets the Margin and Guardrails, which are kept with the Comparison. The report gives how often the candidate beats the baseline on the same problem, with a 95% interval and a verdict.
- Benchmarks are kept on their own branch, `telemachus/benchmarks`, in this Workspace's repository: the settings, Cases, labels and Measurement summaries of every Workflow. Saving one is a commit on that branch, made without touching your working copy, your index or your branches, so there is nothing of it to commit yourself. Freezing a Reference Run also keeps two local refs, `refs/telemachus/cases/<id>/start` and `/result`, which are never pushed. It has no history in common with your code ([details](docs/benchmarks.md#where-benchmarks-are-kept)).
- **Sharing.** When Benchmark mode opens, Telemachus fetches `telemachus/benchmarks` (that branch only) from the Workspace's remote (`origin`, else the first remote), and a line at the top says how many Cases are not shared and how many came from teammates. **Share** pushes that branch, and nothing else, only when you click it; diverged copies are combined with a merge commit on that branch, and a Case changed on both sides asks you to pick one. Telemachus pushes nothing else, and merges nothing else but a Run's own branches into each other: those of its Parallel Paths into the Run's branch, which stays yours to merge ([ADR 0025](docs/adr/0025-a-parallel-path-works-in-its-own-worktree.md)). A Workspace with no remote just keeps them local. See [Sharing Benchmarks](docs/sharing-benchmarks.md). Tried against local bare repositories only, not against a hosted remote.
- A Measurement's full record (`.telemachus/measurements/`) stays on this machine, git-ignored. A small summary goes on the branch, with each Trial's grade, measurements and compressed diff, and Comparisons are kept beside it. A graded Trial's own Run record and repository are deleted, unless you tick **Keep Trial detail** on the Measure sheet (kept in `.telemachus/worktrees/`).
- A Trial's Operator Questions are answered by the **Simulated Operator**, a Model Profile you pick in the Benchmark's Settings; a Measurement is refused without one when a Step of the Workflow may ask ([details](docs/benchmarks.md)). It needs that Provider's key or login and is called once per question.
- Every Trial is a Run that spends like any other: Cases × K of them for each Measurement. It needs a POSIX shell.
- A Judge Grader also calls its judge once per successful Trial, with the Trial's changes and final Output. The judge is a Model Profile named in the Benchmark, needs that Provider's key or login. A Judge Panel is three to five such judges from at least three Providers, each needing its key or login and each called per Trial. Before its verdicts count, you grade some results yourself: a Measurement is refused while the judge has fewer than 30 such labels or agrees poorly with them, and one that only collects results to label gets you the first. Or tick **Measure without requiring labels**: the Measurement can then be compared, and it and its Comparisons are marked **unverified judge**.
- A Trial's shell commands, stdio MCP servers and Grader are confined by the operating system's sandbox to their Trial repository, the network hosts and environment variables the Benchmark lists, and a time limit, all of which you can edit in Benchmark mode ([Trial Confinement](docs/benchmarks.md#trial-confinement)). macOS needs nothing installed. Linux needs `bubblewrap` (`apt install bubblewrap`; Ubuntu 23.10 and later also need `sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0`). Windows has no sandbox here. Without one, a Measurement is refused unless you choose **Run unconfined**, which marks it.
- Confinement on Linux, and confined Measurements against real Providers, are not yet tried.

[Benchmarks](docs/benchmarks.md) has the file format, the verdict's rules, guardrails, budgets, limit pauses, what a Trial sees and how it is confined.

## The Guide

Builder mode has a **Guide** band, the first on the left. Ask it how to do something in the editor or how to design a Workflow. It only gives instructions; it has no tools and never changes a Workflow.

> [!IMPORTANT]
> The Guide is billed by the Provider of the Model Profile you pick for it. With each question that Provider is sent the open Workflow's draft (unsaved edits included), the problems the editor lists for it, and the names and descriptions of your Workspace's skills and MCP tools. Keep secrets out of them.

More, including what is left out and what is kept: [The Guide](docs/guide.md).

## Status

Telemachus is early. These parts have been checked only against fakes or scripted models, not real services:

- the Provider and model pickers, against Anthropic, OpenAI, Ollama, Claude Code and Copilot;
- the Subscription Providers ([what is not verified](docs/subscription-providers.md));
- Context Bounds;
- the Guide;
- Retrospectives, except on `claude-code`, where four have been made of one Run: they found its main causes, but got details wrong, so check a finding before you act on it;
- Benchmark mode, its Judge Graders, its pauses at subscription limits and its budgets on `claude-code` included.

## Documentation

|                                                          |                                                      |
| -------------------------------------------------------- | ---------------------------------------------------- |
| [Glossary](GLOSSARY.md)                                  | The terms used throughout                            |
| [Spec](docs/specs)                                       | The full v1 specification                            |
| [Decisions](docs/adr)                                    | Architecture decision records                        |
| [Subscription Providers](docs/subscription-providers.md) | Claude Code and Copilot, pickers, Context Bounds     |
| [Benchmarks](docs/benchmarks.md)                         | The Benchmark file format, and what a Trial sees     |
| [Security](SECURITY.md)                                  | What Telemachus can reach; reporting a vulnerability |
| [Changelog](CHANGELOG.md)                                | What changed in each version                         |

## Development

```sh
npm run check         # lint, typecheck, tests and build
npm run test:fast     # tests without the slow Benchmark ones; runs before each push
npm run test:e2e      # browser smoke tests
npm run smoke:packed  # install the packed tarball in an empty folder and start it
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [Releasing](docs/releasing.md). Open work is tracked as tickets in [`.scratch`](.scratch); a finished feature's folder is deleted, and `git log` keeps it. Only the agent skills this repository's own workflow uses are tracked under `.claude/skills`; install the rest from [`skills-lock.json`](skills-lock.json) with the skills CLI (not verified here).

## Licence

[MIT](LICENSE)
