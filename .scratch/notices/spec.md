# Notices: one consistent way to tell the user about warnings, errors and infos

**Status:** ready-for-agent

## Problem Statement

Telemachus tells the user about problems in about fifty different places, and each one is built and styled on its own. In Benchmark mode a message can overlap the action buttons. Some messages appear below the part of the page the user is looking at. For example, when "Start as Reference Run" fails because no model is set for the benchmark, the error is rendered below the canvas and the user has to scroll to find it. Errors, warnings and infos look different from mode to mode, so the user can't tell how serious a message is, or where to look for it.

## Solution

Give every message one shared look and one set of placement rules. Each message is a **Notice** with a level: info, warning or error. A Notice takes part in the normal page layout, so it never covers a button. It sits at the top of the panel it concerns and is scrolled into view when it appears. An error stays until the user dismisses it or its cause is fixed. An info may go away on its own. Wherever a Notice can be predicted, as with a missing model, the control that would fail is disabled up front, and a visible reason sits next to it. If the user attempts the action anyway, the error is still shown. Every mode uses the same Notice: Builder, Run, Benchmark, Settings and the Guide.

## User Stories

1. As a Designer in Benchmark mode, I want messages to never cover the buttons, so that I can still press them while a message is showing.
2. As a Designer, I want an error to be visible the moment it appears, so that I never have to scroll to find out why something failed.
3. As a Designer, I want a Notice scrolled into view if it appears off-screen, so that I can't miss it.
4. As a Designer, I want errors, warnings and infos to look different from one another, so that I can tell how serious a message is at a glance.
5. As a Designer, I want the same look for a Notice in every mode, so that I learn it once.
6. As a Designer, I want an error to stay until I dismiss it or fix its cause, so that I don't lose the message before I've read it.
7. As a Designer, I want an info to disappear on its own or on request, so that routine confirmations don't pile up.
8. As a Designer, I want to dismiss a Notice with one click or the keyboard, so that I can clear the screen.
9. As a Designer, I want "Start as Reference Run" disabled when the benchmark has no model, with the reason next to it, so that I know before I click.
10. As a Designer, I want the missing-model error shown at the top of the panel if I start anyway, so that it is not hidden below the fold.
11. As a Designer, I want the error to say what to do next, such as opening Settings to set a model, so that I can fix it quickly.
12. As a Designer, I want a Notice to say which Workflow or Case it is about, so that I don't apply it to the wrong thing.
13. As a Designer, I want a failure message that belongs to one part of a form to sit near that part, so that I see what to fix.
14. As an Operator, I want Run mode messages, such as a failed start or a failed branch, to look like Benchmark mode ones, so that I recognise them.
15. As a keyboard user, I want a Notice to be announced to assistive technology with the right urgency, so that errors interrupt and infos don't.
16. As a keyboard user, I want focus to stay where it was when a Notice appears, so that I'm not pulled out of what I was doing.
17. As a Designer, I want several Notices at once to stack in a fixed order, errors first, so that the worst one is on top.
18. As a Designer, I want the same message not to appear twice, so that the page stays readable.
19. As a Designer, I want Builder mode's editing notes, the ones Telemachus shows after it changes something for me, to look like every other info, so that they are consistent.
20. As a Designer, I want the Guide's errors to look like other errors, so that nothing looks out of place in its panel.
21. As a Designer, I want unusable Model Profile messages in Run mode and Settings to use the same Notice, so that the same problem looks the same in both places.
22. As a maintainer, I want one Notice component and one set of rules, so that a new message is consistent without extra work.
23. As a maintainer, I want the vocabulary "Notice" in the glossary, so that code, docs and UI text use the same word.

## Implementation Decisions

- Add one shared Notice component to the UI. Its interface: a level (info, warning, error), content, an optional action (such as a button that opens Settings), an optional dismiss handler, and a flag for whether it scrolls into view on appearance.
- ~~Notices render in normal layout flow, at the top of the panel they concern.~~ Superseded after trying it: in Builder mode they ended up at the bottom, behind the mode switch, and scrolling them into view pushed the action bar away. The Operator chose, from three prototypes (branch `prototype/notice-place`, variant B), one place for every message: the Notice sign at the top right of the window, the old collapsed warning sign, which also holds the open Workflow's problems. It opens and pulses when a new error, warning or info arrives (the Operator asked for this after trying it closed), and closes on a click elsewhere; the Workflow's problems, checked after each edit, don't open it; field errors go there too, the field keeping its red outline.
- Accessibility: errors and warnings use an assertive live region (`role="alert"`); infos use a polite one (`role="status"`). Appearing doesn't move focus.
- Persistence: errors persist until dismissed or the cause is resolved. Warnings persist while the condition holds. Infos may auto-dismiss.
- Migrate every existing ad-hoc message to the component. That covers Benchmark mode (overview, page, report, settings, sharing, case sheets), Run mode (start sheet, history, Run view and Run panel), the measure and calibration sheets, the Builder status and editing notes, Settings sections, the Guide panel and the Model Profile refusal blocks. The migration should be mechanical, with no change to message wording unless it is unclear.
- Missing model: "Start as Reference Run" is disabled when the Workflow's Benchmark has no model set, and the reason appears next to the button as a warning Notice. An attempted start still shows the error as a Notice at the top of the panel.
- Domain model: add **Notice** to GLOSSARY.md (a message to the Designer or Operator about an error, a warning or something worth knowing, with a level). Check the other terms for conflicts first; none was found for "Notice" at the time of writing.
- Docs: update the Guide's know-how if anything in Builder mode changes, and the README only if something it describes changes. Add a line to the CHANGELOG under Unreleased, since users will notice the change.
- No ADR is needed: this is easy to reverse.

## Testing Decisions

- A good test checks what the user sees and can do, such as the level shown, whether the Notice is in the document, whether a button stays pressable and whether it is announced, and not the component's internals.
- Seam: the highest existing one. The UI render tests under the test/ui folder exercise the shared Notice for its levels, dismissal, persistence and announcement. One end-to-end test in the existing Playwright smoke suite covers "Start as Reference Run" with no model: the button is disabled with a visible reason, and an attempted start shows an error that is in view without scrolling and does not overlap the buttons.
- Prior art: the render tests in test/ui, such as the Guide know-how test, and the existing "Start as Reference Run" e2e in the smoke suite.
- These seams are my proposal. I couldn't confirm them with the Operator, so confirm them before the work starts.

## Out of Scope

- Changing the wording of messages, except where it is unclear.
- A notification centre, history of Notices or any persistence of them across reloads.
- Toasts that overlay the page.
- Changes to what the engine reports as errors.

## Further Notes

- The measure sheet, the Run view and the Builder status pill each have special styling around the `role="alert"` rule. These need checking when they are migrated, because they are most likely where overlap occurs.
- A spec published into `.scratch` is deleted with the feature when its last ticket is resolved (see AGENTS.md).
