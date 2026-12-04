# 01: A Required Skill's script runs in a Step

**What to build:** A Step that declares a Required Skill can call that skill's Skill Scripts from its first Turn, without the shell grant. The model is told the script names along with the skill's content and calls them through one `run_script` Tool (skill, script, list of arguments). The Workspace's own copy of the script runs, with the Run's worktree as working directory. Anything else is refused. See the spec (`../spec.md`) and ADR 0006.

Prefactor first: separate the shell Tool's process handling (time limit, output cap, result format) so both Tools share it.

**Blocked by:** None (can start immediately).

**Status:** resolved

- [x] Skill Scripts are the executable files directly in a skill's `scripts` folder; subfolders and files resolving outside the skill's folder are not Skill Scripts
- [x] `run_script` is offered only when a declared skill has a Skill Script; no shell grant is needed
- [x] Undeclared skills, unknown scripts and path-like names are refused and recorded as refused, and the refusal says what may be called
- [x] The Workspace's copy runs: changing the worktree's copy doesn't change what runs
- [x] Arguments with spaces and shell metacharacters arrive unchanged; there is no standard input
- [x] The worktree is the working directory, and the script's changes appear in the Run's diff
- [x] A non-zero exit returns output and exit code to the model; time limit, output cap and environment match the shell Tool's
- [x] A missing POSIX shell is reported before a Run starts or resumes; on Windows the script is launched through that shell and a shebang counts as executable
- [ ] Calls appear as ordinary Tool calls in Run events and the Run view
- [x] Engine tests use real executable scripts in a fixture Workspace and the scripted fake model

## Comments

Implemented and merged on `integration/skill-scripts`.

- "Calls appear ... in Run events and the Run view" is unticked: calls are ordinary `tool-call` events (refused ones marked), but the Run view shows no Tool calls of any kind.
- Windows launch and shebang detection are covered only by unit tests that pass the platform in; untested on real Windows. In particular, if the shell found is WSL's `bash.exe`, the `C:/...` script path will probably not resolve.
- On Windows, `run_script` adds MSYS variables to the environment to keep arguments unchanged, which the shell Tool does not.
- Only Required Skills bring Skill Scripts here; Available Skills are ticket 02.
