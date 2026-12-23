# 01: Record when Turns and tool calls start and end

**What to build:** Every Turn and tool call of a Run keeps when it started and ended, so that a Step's time can be split into the model's, each tool's and the Operator's. Today only visits, pauses and questions carry times. Build this first: a Run made before it never gets them.

**Blocked by:** None

**Status:** ready-for-agent

- [ ] `turn` and `tool-call` events carry their times, refused and failed calls included, on every Provider kind
- [ ] Tool calls that overlap each keep their own times
- [ ] Records saved before this still load, and refolding a saved record changes nothing (ADR 0012)
- [ ] The Run's timeline and measurements are unchanged
- [ ] ADR 0012's consequence on which events carry times is updated
- [ ] `npm run check` passes
