# 02: The shell tool's fixed 120 s limit

**What to build:** A way for a Step to run a command that takes longer than two minutes. `TIMEOUT_MS` in `src/engine/shell-tool.ts` is fixed, and the tool's description doesn't mention it. In Run `a977a5d3` both Implementer and PR lost two minutes to it on `npm run check`, then ran the command in the background and polled with `sleep`, which cost PR about 12m45s more. Why the background checks stalled there is not known.

Needs its own design session first. Open questions include:

- a longer limit, one the model asks for up to a cap, or one the Designer sets;
- a tool that waits for a background command to end, in place of polling;
- Trials, which have a time limit of their own.

Saying the limit in the tool's description is a small step that needs no design.

**Status:** future
