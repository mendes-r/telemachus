# Skill Scripts are trusted code, run without the shell grant or path limits

Skills commonly bundle executable scripts in their `scripts` folder, and a Step that declares a skill should be able to use them without being handed a general shell. A Step therefore may run each of its skills' Skill Scripts once that skill is in context; they are part of the skill, not Tools the Step declares. The model passes arguments as a list straight to the script, with no shell in between. Telemachus enforces which scripts may run, not what they do once running: a Skill Script is a real process with the Run's worktree as its working directory and the same reach as the user's own scripts. A Step's file path limits bind only Telemachus's own file Tools. Declaring a skill on a Step means trusting its scripts, and the Builder says so.

The script that runs is the one in the Workspace's own skill folder, not the copy in the Run's worktree.

## Considered Options

- **Run the worktree's copy**: it would match the commit the Run started from, but a Step with write access could rewrite a script and then run it, which amounts to a shell grant.
- **Require the shell grant to run Skill Scripts**: no new trust boundary, but it gives every Step that needs one script the power to run any command, which defeats per-Step limits.
- **Sandbox Skill Scripts** (containers, OS sandboxing): would let path limits apply to scripts too, but it is a large cross-platform effort, and many scripts legitimately need the network, toolchains and credentials.
- **A typed schema per script**: no standard declares a script's arguments, and adding metadata to the user's skills would break ADR 0002. The model learns a script's interface from its `SKILL.md` and its `--help`, as the Agent Skills convention expects.

## Consequences

- A Skill Script is started directly through its shebang and executable bit, so it needs a POSIX shell, the same requirement as the shell Tool, checked before a Run starts. A script without the executable bit is reported as an Inventory problem.
- A future sandbox can be added behind the same Tool without changing Workflow files.
