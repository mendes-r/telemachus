# 02: Replies appear as they are written, with Stop

**What to build:** The Designer watches the Guide's answer arrive instead of waiting for all of it, and can press Stop to cut it off. What had arrived stays in the conversation, and the Designer can ask something else.

**Blocked by:** 01: Talk to the Guide

**Status:** resolved

- [x] The answer's text appears while the model is still writing it
- [x] Stop is offered only while an answer is being written, and it ends the model call, not just the display
- [x] After Stop, the partial answer stays and a new question works
- [x] Switching Workflow or reloading during an answer also ends the model call
- [x] `npm run check` and `npm run test:e2e` pass
