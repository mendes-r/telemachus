# 04: Builder, Settings and the Guide use Notices, and the old alert styling goes

**What to build:** Messages in Builder mode (editing notes, the status pill, field and skill problems), Settings (Connections, Model Profiles) and the Guide panel are Notices. Builder's editing notes are infos. Once nothing uses them, the old `role="alert"` style rules and action-bar overrides are removed. Update the Guide's know-how if anything in Builder mode changed, and add a line to the CHANGELOG under Unreleased.

**Blocked by:** 02: Benchmark mode uses Notices, and none covers a button; 03: Run mode, Run view and the measure and calibration sheets use Notices

**Status:** resolved

- [x] No ad-hoc alert messages are left anywhere in the UI
- [x] The old alert styling is deleted
- [x] guide-know-how.md matches Builder mode, and its test passes
- [x] CHANGELOG has an entry
- [x] `npm run check` and `npm run test:e2e` pass

