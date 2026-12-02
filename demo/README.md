# Telemachus demo

`make demo` builds the UI and serves it on http://localhost:4300 (`PORT=... make demo` to change it) over a throwaway copy of `demo/workspace`. A rule-based stand-in model replaces the LLM, so no API keys are needed and every run behaves the same.

Try it:

1. **Builder**: the Inventory lists `AGENTS.md` and the `release-style` skill. Open the _Release notes_ Workflow on the canvas: draft → review (loops back to draft) → publish (behind an Operator-approval Guard).
2. **Run**: pick _Release notes_, enter a version (`2.4.0`) and changes (`Add --json flag; Remove deprecated sync command; Faster startup`), start the Run.
3. Watch review reject the first draft (missing "Breaking changes"), the draft revise, then the Run pause. Approve it (or reject with a comment) and see the `RELEASE_NOTES.md` diff on the Run's own branch.
