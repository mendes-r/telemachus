# Telemachus demo

`make demo` builds the UI and serves it on http://localhost:4300 (`PORT=... make demo` to change it) over a throwaway copy of `demo/workspace`. A rule-based stand-in model (`model.ts`) replaces the LLM, so no API keys are needed. Each Step of the sample Workflow names a Model Profile from `workspace/.telemachus/model-profiles.yaml`. The `claude-code` Provider is wired in so a new Model Profile (the gear, top right) can offer it: a Step or a Guide that uses one runs on your own Claude Code login.

The model is faked; the skills and MCP servers are not. `workspace/.mcp.json` configures two open-source servers from [modelcontextprotocol/servers](https://github.com/modelcontextprotocol/servers), started with `npx`:

- `filesystem` (read-only): the gather Step reads `CHANGELOG.md` with `read_text_file`.
- `memory`: the remember Step records the release with `create_entities`.

They need Node 24+, and network access the first time. The demo's Parallel Paths need git 2.38 or newer. If the Inventory shows a server as failed because the first download was too slow, restart the demo. `__WORKSPACE__` is replaced with the temporary copy's path on start.

Try it:

1. **Builder**: the Inventory lists `AGENTS.md`, the `changelog-source` and `release-style` skills, and both MCP servers with their tools. Open the _Release notes_ Workflow on the canvas: gather → draft → review (loops back to draft) → publish and remember at the same time (both behind an Operator-approval Guard) → announce. **pass** takes both Transitions out of review, so each starts a Parallel Path, and announce, the Joining Step, waits for both. It may write files, as the Joining Step must when its paths can: it settles their conflicts. The second line around draft means it has a Kept Context: it remembers its earlier Visits. Point at it to read so.
2. **Run**: pick _Release notes_ and press the green triangle beside its name. Enter a version (`2.4.0`), optionally extra changes (`Add shell completions; Fix proxy support`), and start the Run.
3. Watch gather read the changelog, review reject the first draft (missing "Breaking changes"), the draft revise, then the Run pause. draft's second Visit says "Continues the context of its own earlier Visits": review hands back only its feedback, not the draft. (The stand-in model follows rules, so this shows where a Kept Context applies, not better writing.) Approve it in the **Run details** band on the left (or reject with a comment), which covers both paths. Then watch publish and remember work side by side in the timeline, each in a git worktree of its own that Telemachus merges before announce starts. The release is recorded in memory, and the diff with `RELEASE_NOTES.md` and announce's `ANNOUNCEMENT.md` is on the Run's own branch (under _Changes_ in the same band).
4. **Guide** (in Builder mode): it answers through the Model Profile shown at the top of its panel; ask something. The stand-in model says it can't really answer.
5. **Retrospective** (a tab of the **Run details** band, once a Run is finished): it needs a real model, such as one on your own Claude Code login. The stand-in model says it can't make one.
