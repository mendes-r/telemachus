# 03: The Retrospective tab in Run details

**What to build:** A third tab, **Retrospective**, after Steps and Figures: the form to start one, its progress, and its reports, as in [the spec](../spec.md).

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] The tab offers to start one only once the Run is finished, and says so before; a Trial has no such tab
- [ ] The form has the optional question and the Model Profile, remembers the last one picked, and says that the Run's contents go to that Provider
- [ ] It goes on when the tab or band is closed, shows that it is at work on return, and can be cancelled
- [ ] A failure is a Notice with the reason; what was asked is still in the form
- [ ] Each finding shows the parts in the spec; "likely" and "shown by the Run" are told apart by words, not colour alone
- [ ] An evidence link opens the Steps tab at that event, and works by keyboard
- [ ] Earlier reports can be opened; each shows its own model, time and tokens
- [ ] "Copy as Markdown" copies the whole report
- [ ] README and CHANGELOG are updated for the feature and where reports are kept
- [ ] `npm run check` and `npm run test:e2e` pass

## The API it builds on (from ticket 02)

- `api.runs.retrospectives` in `src/ui/api.ts`: `list`, `subscribe`, `start`, `cancel`, `remove`. The types are `RunRetrospectives` (`reports`, and `latest` for the one being made or the last that failed or was cancelled) and `Retrospective`, from `src/engine/index.ts`. `latest` has no "dismissed": hiding its Notice is the page's own.
- `Evidence.event` is an index in the record's `events`, with its `step` and `visit`.
- A finding's `cost` leaves out what isn't known: no `workMs` means unknown, not 0, and `incomplete` means it cost at least this. It has tokens only when a whole visit is named.
- A report says these as data, and the tab puts them in words: `times` (`missing` or `partly`: say so), `hasBenchmark` (a Measurement can tell whether a change helped) and `dropped` (findings left out for want of evidence: with no findings left, that is not the same as nothing worth changing).
- `effect: "failure"` findings come first; `certainty` is `shown` or `likely`; `replacement` holds the exact old and new text when there is one.
