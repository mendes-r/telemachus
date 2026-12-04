# Skill Scripts: running a skill's scripts as Tools

Status: ready-for-agent

## Problem Statement

Skills often bundle executable scripts that their `SKILL.md` tells the model to run. In a Step today, a skill is only the text of its `SKILL.md`: the model isn't told where the skill's folder is, and it has no way to run a script unless the Designer grants the shell Tool. The shell grant is all or nothing, so a Designer who wants one script to run must let the Step run any command. A Workflow can therefore either not use a skill as it was written, or give up the limits that make Telemachus worth using.

## Solution

Each executable file in a skill's own `scripts` folder is a **Skill Script**, offered to the model as a **Tool**. A **Step** that declares the skill may call its Skill Scripts once the skill is in context, and nothing else: no shell grant is needed, and any other script or command is refused.

A **Designer** sees in the Inventory which Skill Scripts each skill brings, and sees in the Step panel what declaring a skill grants, with a warning that the scripts are trusted code. An **Operator** sees each call, its arguments, output and exit code in the Run view. Workflow files and the user's skills don't change.

## User Stories

1. As a Designer, I want a skill's scripts to work inside a Step without any extra setup, so that skills behave the way their authors wrote them.
2. As a Designer, I want declaring a skill on a Step to grant that skill's Skill Scripts, so that I control scripts the same way I control skills.
3. As a Designer, I want a Step to run Skill Scripts without the shell grant, so that one script doesn't cost me every command.
4. As a Designer, I want a Step that declares no skill to be offered no way to run scripts, so that the default stays closed.
5. As a Designer, I want a Required Skill's Skill Scripts to be callable from the Step's first Turn, so that the Step can start work immediately.
6. As a Designer, I want an Available Skill's Skill Scripts to be callable only after the model loads the skill, so that the model reads how to use a script before running it.
7. As a Designer, I want a call to a script of an undeclared skill to be refused, so that a Step can't act outside its remit.
8. As a Designer, I want a call to anything outside a skill's `scripts` folder to be refused, including through `..`, absolute paths or symlinks, so that the grant can't be widened by the model.
9. As a Designer, I want a Step's file write access not to let it change the script that runs, so that write access never turns into running arbitrary commands.
10. As a Designer, I want the Inventory to list each skill's Skill Scripts, so that I know what a skill can do before I use it.
11. As a Designer, I want a file in `scripts` that isn't executable to appear as an Inventory problem, so that I find out before a Run rather than during it.
12. As a Designer, I want two copies of a skill whose scripts differ to be flagged as a conflict, so that I'm not surprised by which one runs.
13. As a Designer, I want the Step panel to list, read-only, the Skill Scripts each declared skill brings, so that I see exactly what I'm granting.
14. As a Designer, I want the Step panel to say that granting a skill means trusting its scripts, so that I know path limits don't apply to them.
15. As a Designer, I want my existing Workflow files to keep working unchanged, so that adopting this costs nothing.
16. As a Designer, I want my skills read and run in place, never moved or rewritten, so that they keep working in my IDEs.
17. As an Operator, I want to be told before a Run starts if its Steps need a POSIX shell and none is available, so that the Run doesn't fail halfway.
18. As an Operator, I want each Skill Script call shown with its skill, script, arguments, output and exit code, so that I understand what ran.
19. As an Operator, I want refused calls marked as refused, so that I can see a model trying to step outside its remit.
20. As an Operator, I want a script's changes to files to appear in the Run's diff, so that I review them like any other change.
21. As an Operator, I want scripts to run in the Run's worktree, so that my working copy isn't the place they work in by default.
22. As an Operator, I want a hanging script to be stopped after a time limit, so that a Run can't hang forever.
23. As an Operator, I want very large script output to be truncated, so that a Run stays affordable and readable.
24. As an Operator, I want a resumed Run to keep offering the same kind of Skill Scripts after an approval pause, so that pausing doesn't change what Steps can do.
25. As a model working in a Step, I want to be told which Skill Scripts each skill in context has, so that I don't have to guess names.
26. As a model working in a Step, I want to pass arguments as a list that reaches the script unchanged, so that quoting never alters them.
27. As a model working in a Step, I want a failing script to return its output and exit code rather than end the Run, so that I can correct the call and try again.
28. As a model working in a Step, I want a refusal to say which Skill Scripts I may call, so that I can recover.

## Implementation Decisions

- **Domain.** Follow the glossary's **Tool** and **Skill Script**, and ADR 0006.
- **Discovery.** The skill reader also records each skill's Skill Scripts: the executable files directly in the skill's `scripts` folder. Files in subfolders are not Skill Scripts, so helper modules have a place to live. A non-executable file directly in `scripts` is reported as an Inventory problem. A file that resolves outside the skill's folder is not a Skill Script and is reported too. A skill without a `scripts` folder is unchanged.
- **Inventory shape.** A skill Resource gains a list of its Skill Scripts (name and path). Conflict detection also compares scripts: copies of a skill with different script names or contents conflict. Live refresh covers changes under `scripts`.
- **Which copy runs.** The script in the Workspace's own skill folder, from the same location as the `SKILL.md` the Step was given. Never the copy in the Run's worktree.
- **The Tool.** The Step runner offers one Tool, `run_script`, with the arguments `skill`, `script` and `args` (a list of strings). It is offered only when at least one of the Step's declared skills has a Skill Script. The skill content given to the model, preloaded or loaded on demand, is followed by the names of its Skill Scripts.
- **Enforcement** lives in the Tool's code, not the prompt. A call is refused, and recorded as refused, unless the skill is declared by the Step, is in context (Required, or Available and already loaded), and the script is one of its discovered Skill Scripts. Names are matched exactly; no path is built from model input.
- **Execution.** The file is started directly, honouring its shebang, with the Run's worktree as working directory. Arguments are never interpreted by a shell. On Windows the script is launched through the POSIX shell in a way that passes the arguments through untouched, and a file starting with a shebang counts as executable. No standard input. Environment, time limit, output cap and result format (combined output, then the exit code) are the same as the shell Tool's.
- **Preflight.** A Run whose Steps declare any skill with Skill Scripts needs a POSIX shell. The existing missing-shell check covers it, with a message that no longer speaks only of the shell grant. A resumed Run is checked the same way.
- **Records and telemetry.** Calls use the existing tool-call event and tool-call span, so Run records, measurements, Turn counting and the Run view need no new shape.
- **No Workflow schema change.** The grant follows from the Step's declared skills.
- **UI.** The Inventory lists Skill Scripts under each skill. The Step panel lists them read-only under each declared skill, with the trusted-code warning. The server only passes through what the engine reports.
- **Docs.** The README describes Skill Scripts where it describes what a Step can do.

## Testing Decisions

- A good test asserts only what a Designer or Operator would observe: Inventory contents, problems and conflicts, which Tools a Step was offered, what the model received back, Run events, the Run's diff, and errors raised before a Run starts. It does not assert how a process was spawned or how scripts are stored internally.
- **One seam, the engine's public surface**, as in v1: a temporary git fixture Workspace with real executable scripts, and the scripted fake chat model, which can script misbehaviour. No new seams. The fixture Workspace helper gains a way to mark a file executable.
- To cover: discovery (executable, non-executable, subfolder, symlink out, no folder); conflicts between copies; a Required Skill's script runs on the first Turn; an Available Skill's script is refused before loading and runs after; undeclared skill, unknown script and path-like names are refused; no `run_script` when no declared skill has scripts; arguments containing spaces and shell metacharacters arrive unchanged; worktree as working directory and changes in the diff; rewriting the worktree copy doesn't change what runs; non-zero exit is returned to the model; output truncation; missing shell reported before the Run starts.
- **Prior art:** the engine tests for skills in Steps, the shell Tool, shell lookup, the skill Inventory and live refresh.
- **UI** stays a thin adapter with no separate tests.

## Out of Scope

- Scripts not attached to a skill, or outside a skill's `scripts` folder.
- Skill Scripts as Guards, or run by the engine itself.
- Per-script grants or exclusions on a Step.
- Declared argument schemas or one Tool per script.
- Sandboxing, or applying a Step's file path limits to scripts.
- The experimental `allowed-tools` frontmatter field.
- Installing script dependencies.

## Further Notes

- Skill Scripts have the reach of the user's own scripts, including the network and the process environment, which may hold provider keys. ADR 0006 accepts this.
- Because the Workspace's copy runs, editing a script during a Run affects later calls in that Run.
- Two choices above weren't discussed during design and are easy to change: files in subfolders of `scripts` are ignored, and the time limit and output cap match the shell Tool's.
