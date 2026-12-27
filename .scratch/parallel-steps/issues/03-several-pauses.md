# 03: Several pauses in one Run

**What to build:** Several paths can wait on the Operator at once, and each is decided on its own.

LangGraph gives its interrupts only when the whole graph has stopped, so a waiting path must announce itself with an event before that, and only once although its node runs again on resume. A pause is resumed by its interrupt's id. `runs.ts` reads only the first interrupt today.

**Blocked by:** 02

**Status:** resolved

- [x] `RunState` holds a list of pauses, and the record, the pending approvals and the server API say which one is meant.
- [x] The Run is `paused` only when every path has arrived or waits.
- [x] A decision made while another path runs is kept, shown as made, and takes effect when the graph stops.
- [x] Deciding one pause leaves the others waiting, also after Telemachus is restarted.
- [x] One approval covers a starting Step's whole Output; its rejection starts no path.
- [x] A Run paused by an earlier version can still be resumed.
- [x] A Trial's Guards are all approved, not only the first.
