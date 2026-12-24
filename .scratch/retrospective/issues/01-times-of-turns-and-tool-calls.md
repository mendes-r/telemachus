# 01: Record when Turns and tool calls start and end

**What to build:** Every Turn and tool call of a Run keeps when it started and ended, so that a Step's time can be split into the model's, each tool's and the Operator's. Today only visits, pauses and questions carry times. Build this first: a Run made before it never gets them.

**Blocked by:** None

**Status:** resolved

- [x] `turn` and `tool-call` events carry their times, refused and failed calls included, on every Provider kind
- [x] Tool calls that overlap each keep their own times
- [x] A tool call under way when the Run is cancelled is kept, as failed, with its own times
- [x] Records saved before this still load, and refolding a saved record changes nothing (ADR 0012)
- [x] The Run's timeline and measurements are unchanged
- [x] ADR 0012's consequence on which events carry times is updated
- [x] `npm run check` passes
