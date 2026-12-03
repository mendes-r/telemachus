# UI redesign: flat, mode-coloured, dock-based

Status: ready-for-agent

## Problem Statement

Telemachus works, but its UI is a single unstyled column. In **Builder mode** the **Designer** scrolls past the Inventory and a Workflow list before reaching the canvas, and the Step and Transition panels sit below the canvas rather than beside it. In **Run mode** the **Operator** scrolls through Workflows, pending approvals, the Run view, Run history and Performance stacked one after another. Nothing visually tells the two modes apart, so a Designer testing a Workflow can lose track of whether they are editing it or running it. Actions are scattered: Save sits next to Delete Workflow, and the actions a Run needs (Cancel, Approve, Reject, Discard branch) are buried at different depths of the Run view. A Run waiting at an approval **Guard** is easy to miss, especially from Builder mode.

## Solution

A flat, calm redesign with one layout rule used in both modes: **the content fills the left, every panel lives in a dock on the right, and the actions for what you're looking at sit in a floating bar at the bottom of the content**.

- Each mode has its own colour scheme, so the mode is clear at a glance. Builder mode uses a navy, slate, teal and yellow palette. Run mode uses a blue-grey palette. The mode colour fills the frame. The work area stays on a shared off-white so content is always easy to read.
- The style is flat and draws on waaark.com: compact, tool-like density, solid colour blocks, rounded shapes. There are no shadows and no gradients, and the only motion is the dock panel slide. Flat illustrations appear only on the two empty screens.
- The right-hand dock is a set of thin vertical bands. Clicking one expands it into a panel and collapses any other: at most one is open at a time, and all can be collapsed. An open panel pushes the content narrower, never covers it.
- Builder mode has two bands, Inventory and Details. The canvas fills the rest. The bottom bar holds the Workflow switcher, Add Step, Save, Delete Workflow and the unsaved-changes status.
- Run mode has three bands: Start Run, Runs and Performance. The centre shows the selected **Run** as a read-only copy of its **Workflow** graph, with each **Step** coloured by status, and the Run's details below it. The bottom bar holds whatever the Run needs from the Operator next: Cancel Run, Approve/Reject with a comment, or Discard branch.
- A pending approval shows as a badge on the Runs band and on the Run side of the mode toggle, so it is visible from anywhere.

## User Stories

### Modes and colour

1. As a Designer, I want Builder mode and Run mode to have clearly different colour schemes, so that I always know which mode I'm in.
2. As a Designer, I want the mode colour on the frame (the full-height dock strip and the bottom bar) rather than behind my content, so that the content stays easy to read in both modes.
3. As an Operator, I want Run mode to use a calm, neutral blue-grey palette, so that Run statuses stand out against it.
4. As a Designer, I want Builder mode to use a livelier palette with a yellow accent, so that the primary action while editing is unmistakable.
5. As a Designer, I want the mode toggle at the top of the dock as a floating pill, styled like the bottom action bar, with Builder and Run, so that switching modes is one click from anywhere.
6. As a Designer, I want switching modes to change only the view and never what I'm allowed to do, so that I can test my own Workflows in Run mode.
7. As a Designer, I want all text in both colour schemes to meet WCAG AA contrast, so that the UI is readable for everyone.
8. As an Operator, I want every Run and Step status shown with an icon and a text label as well as a colour, so that I can read statuses without relying on colour.
9. As an Operator, I want status colours to be the same in both modes, so that "failed" always looks the same.

### Look and feel

10. As a Designer, I want a flat look with large headings, generous whitespace and solid colour blocks, so that the UI feels simple and calm.
11. As a Designer, I want the only motion to be a short slide (150-200ms) when a dock panel opens or closes, switched off under reduced-motion, so that the UI never distracts me or makes me wait.
12. As a Designer, I want every icon-only action shown as a circle and every action or input with text shown as a pill, so that controls look consistent and recognisable.
13. As a Designer, I want no shadows or gradients, with separation coming from solid colour, so that the style stays flat.
14. As a Designer, I want the UI to use my system's own fonts, so that it works fully offline and loads instantly.
15. As a Designer, I want a friendly illustration and a single clear action when no Workflow is open, so that I know how to start.
16. As an Operator, I want a friendly illustration and a single clear action when no Run is selected, so that I know how to start one.

### The dock

17. As a Designer, I want every panel collapsed by default into a thin band on the right, so that the canvas gets the most room.
18. As a Designer, I want each collapsed band to show an icon and a vertical label, so that I can tell the bands apart without opening them.
19. As a Designer, I want clicking a band to expand its panel and collapse any other open panel, so that only one panel competes for my attention.
20. As a Designer, I want clicking an open panel's header to collapse it, so that I can return to a full-width canvas.
21. As a Designer, I want an open panel to push the content narrower rather than cover it, so that what I selected never ends up hidden behind its own panel.
22. As a Designer, I want Esc to collapse the open panel and return focus to its band, so that I can close it without the mouse.
23. As a keyboard user, I want every band to be a real button that announces whether it is expanded, so that I can use the dock with a keyboard or screen reader.
24. As a Designer, I want panels to open at a fixed, comfortable width, so that the layout stays predictable.

### Builder mode

25. As a Designer, I want the canvas to fill the content area, so that I can see and edit the whole Workflow.
26. As a Designer, I want an Inventory band holding the Workspace Context, skills, MCP servers, conflicts and problems, so that I can check my Resources while designing.
27. As a Designer, I want a Details band showing the Workflow's settings when nothing is selected, so that I can edit its name and Run Inputs.
28. As a Designer, I want selecting a Step on the canvas to open the Details band with that Step's settings, collapsing Inventory, so that I never have to look for the panel.
29. As a Designer, I want selecting a Transition on the canvas to open the Details band with that Transition's settings, so that I can edit its Guard.
30. As a Designer, I want clicking empty canvas to keep Details open but switch it back to the Workflow's settings, so that the panel doesn't jump shut under me.
31. As a Designer, I want a floating action bar at the bottom of the canvas, so that the Workflow's actions are always in the same place.
32. As a Designer, I want a Workflow switcher pill in the action bar that opens upward and lists every Workflow, so that I can move between Workflows without leaving the canvas.
33. As a Designer, I want to create a new Workflow from a name field at the end of the switcher, so that creating and opening Workflows happens in one place.
34. As a Designer, I want Add Step, Save and Delete Workflow as circles in the action bar, so that the common actions are one click away.
35. As a Designer, I want an unsaved-changes status pill in the action bar, so that I know when my work isn't saved.
36. As a Designer, I want ⌘S / Ctrl+S to save the open Workflow, so that saving feels like every other editor.
37. As a Designer, I want every circle to show a tooltip on hover and on keyboard focus, and to carry an accessible name, so that icon-only actions are never a guess.
38. As a Designer, I want Delete Workflow to expand in place into "Delete <name>? Delete / Cancel", so that I can't delete a Workflow by accident.
39. As a Designer, I want the "file changed on disk, reload" notice to appear in the action bar, so that it's noticed where I'm already looking.
40. As a Designer, I want the selected Step and the Transition lines drawn in the accent colour, so that my selection and the Workflow's flow are obvious.
41. As a Designer, I want each Step with a validation problem outlined in the status red with a warning icon, so that I can see what to fix on the canvas.
42. As a Designer, I want the full list of validation problems at the top of the Details band, so that I can work through them one by one.

### Run mode

43. As an Operator, I want a Start Run band where I pick a Workflow and fill in its Run Inputs, so that starting a Run is one place.
44. As an Operator, I want starting a Run to open it in the centre and collapse the dock, so that I can watch it from the first Step.
45. As an Operator, I want a Runs band with pending approvals pinned at the top and Run history below, so that what needs me comes first.
46. As an Operator, I want a Performance band showing cost, latency, retries and Eval scores per Run, Workflow Version and approval Guard, so that I can compare how Workflows perform.
47. As an Operator, I want the Performance band to open wider than the others, so that its tables fit.
48. As an Operator, I want the selected Run's centre view to start with a read-only copy of the Workflow graph, so that the graph the Designer drew is the graph I watch.
49. As an Operator, I want each Step in that graph coloured by its status (not started, running, waiting for approval, succeeded, failed) with an icon and a label, so that I can see at a glance where the Run is.
50. As an Operator, I want the Run's events, model activity, failed attempts, Eval scores, skills loaded, Outputs and changes listed below the graph, so that I can inspect what happened.
51. As an Operator, I want clicking a Step in the graph to filter the details below to that Step, so that I can focus on one Step at a time.
52. As an Operator, I want a floating action bar at the bottom of the Run view, so that the Run's actions are always in the same place.
53. As an Operator, I want Cancel Run in the action bar while the Run is in progress, so that I can stop it quickly.
54. As an Operator, I want the action bar to turn into a comment field with Approve and Reject when the Run is waiting at an approval Guard, so that the decision is right where I look.
55. As an Operator, I want Reject disabled until I've written a comment, so that the Step always gets feedback.
56. As an Operator, I want Discard branch in the action bar once the Run has finished, so that I can clean up a failed or unwanted Run.
57. As an Operator, I want a badge with the number of pending approvals on the Runs band, so that I notice them while the band is collapsed.
58. As a Designer, I want the same badge on the Run side of the mode toggle, so that I notice a waiting Run while I'm in Builder mode.

### Platform

59. As a Designer, I want the layout designed for desktop windows from about 1024px wide, so that it fits next to my IDE.

## Implementation Decisions

- **UI only.** The engine, the HTTP API and the Workflow file format don't change. Every screen keeps using the endpoints it uses today.
- **Vocabulary.** The UI uses the glossary terms exactly, including the new **Builder mode** and **Run mode** entries. "Runner" never appears.
- **Styling.** Plain CSS with custom properties in one stylesheet bundled by Vite. No CSS framework, component library or new dependency. The inline styles currently in the components are removed. The root element carries a `data-mode` attribute (`builder` or `run`), and each mode's palette is a set of custom properties under that attribute. Components only ever refer to semantic tokens (frame, frame-muted, accent, primary-fill, on-primary, text, text-secondary, border, surface), never raw hex values.
- **Palettes.**
  - Builder mode: `#252B48` (frame, text on yellow), `#445069` (frame-muted), `#5B9A8B` (accent: selected Step, Transition lines, icons, borders), `#F7E987` (primary fill).
  - Run mode: `#27374D` (frame, primary fill), `#526D82` (secondary text), `#9DB2BF` (borders and dividers), `#DDE6ED` (subtle surfaces).
  - Both modes share one neutral off-white work-area surface and one dark text colour for body copy.
- **Contrast rules** (from measured ratios):
  - Builder primary action: yellow fill with navy text (11.2:1).
  - Teal is never used for text, neither on white (3.3:1) nor under navy text (4.2:1). It is for non-text elements only, which need 3:1.
  - Yellow is never used on white (1.2:1).
  - Run primary action: `#27374D` fill with white text (12.1:1). `#526D82` is allowed for secondary text on white (5.4:1). `#9DB2BF` is for borders only (2.2:1).
  - Yellow on the Builder frame (11.2:1) and white on the Run frame (12.1:1) are the frame's text and highlight pairs.
- **Status colours.** A separate set of tokens shared by both modes: not started, running, waiting for approval, succeeded, failed. Each is always shown with an icon and a text label. The same red is used for validation problems in Builder mode.
- **Shapes.** Icon-only buttons are circles. Buttons, inputs, selects, status chips, the switcher and the mode toggle are pills. No square-cornered controls, no shadows, no gradients, no transitions or animations except the dock panel slide. Panels and cards use rounded corners.
- **Typography.** System font stack. Compact scale: 13px base, 12px secondary, headings about 18/15/13px. Buttons are about 28px tall with 1px borders and the pill shape kept.
- **App shell.** There is no top bar. The content area fills the left; the dock is a full-height strip in the mode colour on the right, with the mode toggle (a floating pill of `aria-pressed` buttons, like the action bar) at its top and the pending-approval badge on its Run side. The product name appears only as the window title.
- **Dock module.** One shared dock component used by both modes. Its interface takes the list of bands (id, label, icon, optional badge count, open width) and the open band id, or none, with a change callback. The parent owns the open band, so Builder can open Details when a Step is selected and Run mode can collapse the dock when a Run starts. Rules:
  - At most one band is open at a time, and none open is allowed.
  - Clicking the open band's header collapses it.
  - Esc collapses it and returns focus to its band.
  - Bands are buttons with `aria-expanded` and an accessible name.
  - Collapsed bands are about 40px wide. Open panels are about 360px, and Performance is about half the window. No drag-resize.
  - The dock is a sibling of the content in a flex layout, so an open panel pushes the content narrower.
- **Action bar module.** One shared floating bar, centred along the bottom of the content area and filled with the mode's frame colour. Every circle gets an accessible name and a tooltip that shows on hover and focus. Builder and Run each supply their own contents.
- **Builder mode.**
  - Bands: Inventory (today's Inventory content) and Details (today's Workflow, Step or Transition panel, switching on the selection exactly as it does now). Selecting a Step or Transition opens Details. Clicking empty canvas keeps Details open and shows the Workflow's settings.
  - Action bar: the Workflow switcher pill (opens upward, lists Workflows, ends with a "New Workflow" name field and a Create pill), then Add Step, Save and Delete Workflow as circles, then the unsaved-changes / saved status pill.
  - Delete expands in place into a confirmation pill, with no browser dialog.
  - The "file changed on disk" notice and its Reload action appear as a pill in the action bar.
  - ⌘S / Ctrl+S saves while the editor is open. It is the only keyboard shortcut.
  - The validation problems list moves to the top of Details. Steps with problems get a red outline and a warning icon on the canvas.
- **Run mode.**
  - Bands: Start Run (Workflow picker and today's Run form), Runs (pending approvals pinned at the top, then Run history, with a badge counting pending approvals), and Performance (today's Performance screen: Runs, Workflow Versions, approval Guards).
  - Starting a Run selects it and collapses the dock.
  - The centre shows the selected Run: a read-only canvas built by reusing the Builder canvas component in a non-editable mode, with Step status shown by colour, icon and label. The existing Run details follow below it.
  - Clicking a Step in the graph filters those details to that Step. Clicking it again or clicking empty canvas clears the filter.
  - Action bar: Cancel Run while in progress. While waiting at an approval Guard, a comment field plus Approve and Reject pills, with Reject disabled until there's a comment. Discard branch once the Run has finished.
- **Empty screens.** "No Workflow open" (Builder) and "No Run selected" (Run) each show one flat inline-SVG illustration (about 120px, with a 15px heading) in the mode's palette and one primary pill: New Workflow, which opens the switcher's name field, or Start a Run, which opens the Start Run band. These are the only illustrations in the UI.
- **Accessibility.** Pending-approval badges have an accessible label (for example "2 pending approvals"). Focus states are clearly visible in both palettes. The existing accessible names of controls and regions are kept where the control still exists, to reduce churn.
- **Viewport.** Designed for windows 1024px wide and up. There is no mobile layout.

## Testing Decisions

- **No new tests in this work.** Tests for the new UI will be written later, once the UI is stable.
- The existing Playwright smoke suite (the mode toggle, creating and saving a Workflow, and approving a Run) may break when controls move, for example "Create Workflow" moving into the switcher and approval moving into the action bar. Update only its selectors and steps so it keeps covering the same three behaviours. Add no new cases.
- The existing unit tests for the editor's form state, pickers and the schema round-trip must keep passing unchanged. The redesign shouldn't touch the logic they cover.
- `npm run check` must pass.
- What makes a good test, for later: drive the real UI through user-visible roles and labels against the fixture Workspace and the scripted model, as the current smoke suite does. Never assert on implementation details such as class names.

## Out of Scope

- A terminal UI (TUI), now or as a parallel front end.
- Dark mode, and any theme besides one light scheme per mode.
- Mobile or narrow-window layouts below about 1024px.
- Animations, transitions and motion effects other than the dock panel slide.
- Drag-to-resize panels.
- Keyboard shortcuts beyond ⌘S / Ctrl+S and Esc.
- Illustrations anywhere other than the two empty screens.
- Any change to the engine, server API, Workflow file format or permissions.
- New automated tests.

## Further Notes

- The reference style is waaark.com without its motion, using the two palettes the user supplied rather than waaark's own colours.
- Assigning Palette B to Run mode is deliberate. Its lack of strong hues leaves room for the status colours, which matter most in Run mode. Palette A's teal and yellow would be read as success and warning.
- The mode toggle changes only the view, never permissions (spec 0001, story 15). The colour schemes show which mode you're in, not who you are.

## Revision: streamline pass

- Top bar removed; toggle moves to the dock (see App shell).
- Smaller type and controls (see Typography).
- Dock panels slide open/closed; the content width follows. Disabled under `prefers-reduced-motion`.
- Popups (Workflow switcher, delete confirmation) and dock panel forms align labels and fields on one grid; verify each with a screenshot.
