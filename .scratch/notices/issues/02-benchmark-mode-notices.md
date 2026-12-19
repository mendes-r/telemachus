# 02: Benchmark mode uses Notices, and none covers a button

**What to build:** Every message in Benchmark mode (overview, page, report, settings, sharing, case sheets) is a Notice, placed at the top of the panel it concerns or beside the field it is about. The overlap between messages and the action buttons is gone. Wording stays unless unclear.

**Blocked by:** 01: Notice component, and the Reference Run start shows its errors up front

**Status:** resolved

- [x] Benchmark mode has no ad-hoc alert messages left
- [x] A test shows a Notice and the action buttons both present and pressable in Benchmark mode
- [x] `npm run check` and `npm run test:e2e` pass

