# TELEMACHUS

        ▄██▄
     ▄██▀

▄██▀
██▀
██▄
▀██▄
▀██▄
▀▀

## What a Step can do

A Step can use only what it declares: its Required and Available Skills, MCP tools, the file Tools (limited to path patterns) and the shell Tool.

### Skill Scripts

Each executable file directly in a skill's `scripts` folder is a Skill Script. Declaring the skill on a Step grants its Skill Scripts, with no shell grant and no change to the Workflow file or the skill:

- The model calls them through the `run_script` Tool, passing arguments as a list that reaches the script unchanged. Any other skill or script name is refused.
- A Required Skill's scripts can be called from the first Turn, an Available Skill's only once the model has loaded it.
- The copy in the Workspace runs, not the one in the Run's worktree. The worktree is its working directory.
- The time limit and output cap are those of the shell Tool. A POSIX shell must be available.

**Granting a skill means trusting its scripts.** They are trusted code with the same reach as your own scripts, including the network and the process environment, and a Step's file path limits don't apply to them. See [ADR 0006](docs/adr/0006-skill-scripts-are-trusted-code.md).

Files in subfolders of `scripts` are not Skill Scripts. The Inventory reports a file in `scripts` that isn't executable or that resolves outside the skill's folder.
