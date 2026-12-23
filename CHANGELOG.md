# Changelog

Notable changes for people who use Telemachus. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). Before 1.0, a minor version may change the Workflow file format. [Releasing](docs/releasing.md) says how a release is cut.

## [Unreleased]

First release.

- A Transition out of a branching Step can hand on only the Output Fields you tick under **Handed on**; the others are kept from the next Step. A field handed on is filled in when that Transition is taken, even if optional, and a Run waiting for approval marks which fields go on. The Review loop template now hands on the draft.
- Enforced Workflows: Steps joined by Transitions, run by Telemachus as a fixed state machine, with Output-schema and Operator-approval Guards, branches and loops.
- Builder mode to design Workflows, with the Guide; Run mode to start, follow, approve and review Runs on their own branch and worktree.
- The Run panel reads like a chat: replies, questions and Outputs are drawn as Markdown, Output Fields by name, and each tool call opens to what it was given and answered. A model's reasoning can be read in full while it streams, then folds to one line that opens again until you leave the Run; it is never saved. Calls that worked are folded together, each Step shows its status, and a branching Step says where it went and why. The Run's figures and the Guide read the same way.
- The Run details band, on the left of Run mode, holds everything about a Run: a vertical timeline, with a block for each visit to a Step, as tall as it took, and beside it the Run panel or the figures. It opens with a Run and when the Run waits for you, and picking a visit or a Step shows it there. Runs recorded before this have no timeline.
- The Guide is the first band on the left of Builder mode. Nothing is docked on the right any more, so the graph has that room.
- An Answer to an Operator Question can hold images: drop, paste or pick up to 5 (PNG, JPEG, GIF or WebP, 5 MB each), with or without text. They work on every Provider; attaching is off when Copilot says the model can't see. If a Provider refuses an image, the Step goes on with the text alone and the Run panel says so. Images are held in memory until the Run finishes and never saved to disk, and an API Provider's calls that hold one are left out of LangSmith tracing. In a Context Bound on Claude Code, a Step that may ask, and the Step after it, now read the shared context again instead of continuing a session.
- Copilot sessions keep their files in Telemachus's memory instead of under `~/.telemachus/copilot`, so nothing of them is left on disk.
- API Providers (`anthropic`, `openai`, `azure-openai`, `ollama`) and Subscription Providers (`claude-code`, `copilot`).
- Model Profiles: names the Workspace gives to a Provider's model, which Steps and the Guide pick. They, and this machine's Connections, are edited in the settings view.
- Connections: per-machine, non-secret Provider values (such as `GH_HOST`) in `~/.telemachus/settings.json`. Every Provider reads the shell, then Connections, then the Workspace `.env`.
- Context Bounds, so connected Steps can share one model context. A bound is drawn as one rounded outline around its Steps, and Steps outside it are kept out of it.
- Transitions are drawn as smooth curves, in rounded bends when a Step is in the way; they keep to their own lanes and hop where they cross.
- A Step starts folded to its title and model, and can be unfolded to show its skills and tools, one by one or all at once; folded Steps are all the same height.
- The Outline, in Builder mode, lists everything in the Workflow; what you select opens in its place in the list, with its settings under its name.
- Steps never overlap, snap to the canvas grid, and are a whole number of grid cells high, so they can be lined up.
- Benchmark mode, early: run two Workflow Versions K times each on every Benchmark Case of a committed Benchmark, each Trial in a repository with no history, grade it with a command or a check on an Output field, and get a verdict from how often the candidate beats the baseline on the same Case, with a 95% interval, a Margin fixed in advance and a permutation test beside it. Graders are checked before anything is spent.
- Benchmark mode draws the open Workflow faded behind three bands, Measurements, Benchmark Cases and Settings, each able to take the full width. Measurements shows the verdict of a Comparison between the two Measurements it compared. Measure is one green button beside the Workflow's name.
- A Measurement's report gives pass^k and pass@k, cost, Turns, duration and Visits with optional guardrail limits, a strip of every Trial per Benchmark Case, and, before the start, a cost estimate from past Runs.
- Trial Confinement: a Trial's shell commands, stdio MCP servers and Grader run in the operating system's sandbox (macOS; Linux with `bubblewrap`), held to their Trial repository, the hosts and environment variables the Benchmark lists and a time limit. Benchmark mode edits these. Without a sandbox a Measurement is refused unless run unconfined.
- A Judge Grader has a model, named in the Benchmark, grade what each Trial left behind against your rubric, pass/fail or a score, and the report shows its reasoning and what it cost. A judge from a Provider only one side uses is refused.
- Judge Panels: three to five judges from at least three Providers grade by majority (a tie fails) or by the mean of their scores. Every member's vote and reasoning are kept, the Trials they split on are listed for labelling, and calibration is measured for each member and for the panel.
- Calibration Labels: grade Trials' results yourself in the report. They are kept in the Benchmark, and a judge is measured against them (Cohen's κ): a Measurement is refused below 30 labels or κ 0.4, and says the judge is not yet fully calibrated below 100 labels and κ 0.6.
- A Benchmark Run is now called a Measurement everywhere: the Measurements band, the Measure and Compare sheets, reports and notices. Reference Run, Benchmark Case and Benchmark keep their names.
- A Measurement can be stopped, or given a budget, and pauses at a subscription limit and goes on by itself.
- A Benchmark Case can start from Starting Files kept in its Benchmark instead of a Workspace commit, so a Benchmark folder copied into another Workspace runs there. Add, replace and remove them in the Case form, or copy the files a Run started from into a new Case.
- An example portable Benchmark, `examples/benchmarks/code-tasks`: five small coding tasks with hidden tests and reference patches, to copy into a Workspace.
- Make Benchmarks and Benchmark Cases in Benchmark mode, or a Case from a Run in the Run view. They are written as plain YAML for you to commit.
- Measurements per Workflow Version: cost, Turns, Visits and retries. A committed change to the Workflow, any file in the folder of a skill its Steps declare, or a Model Profile they name makes a new Workflow Version.
- `telemachus [workspace]`, with `--help` and `--version`. It refuses to start on a folder that is not a git repository with a commit.
- The local server only answers its own page: it refuses other hostnames and changes sent by other sites.
- Notices: every message (errors, warnings and infos) in Builder, Run and Benchmark mode, the Guide and the settings goes to one place, the messages sign at the top right of the window, with the open Workflow's problems. It takes the colour of the most serious new message, pulses and opens when a new one arrives, and closes on a click anywhere else, so it never stays over a button. The Benchmark sharing status and the "names no judge" warning are messages there too.
- The Workflow switcher: the open Workflow is the first part of the mode switch, in every mode. Click it, or press Ctrl+K (Cmd+K on a Mac), to find a Workflow by name or create one from a Workflow Template, previewed as you choose; with none open, the canvas offers both. It replaces the Workflows band of Builder, Run and Benchmark mode, and asks before unsaved edits are dropped, Builder mode included.
