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
