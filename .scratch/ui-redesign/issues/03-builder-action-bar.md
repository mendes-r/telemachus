# 03: Builder action bar

**What to build:** A floating action bar, centred along the bottom of the canvas and filled with the frame colour, holds every Workflow action in **Builder mode**. From left to right:
- the **Workflow switcher** pill, which opens upward, lists every Workflow and ends with a "New Workflow" name field and a Create pill;
- **Add Step**, **Save** and **Delete Workflow** as circles;
- an unsaved-changes / saved status pill.

Delete expands in place into "Delete <name>? Delete / Cancel", with no browser dialog. The "file changed on disk" notice and its Reload action appear as a pill in the bar. ⌘S / Ctrl+S saves the open Workflow. Every circle has an accessible name and a tooltip that shows on hover and on keyboard focus. The old Workflow list, create form and toolbar are gone. The bar is built as one reusable component so Run mode can reuse it.

**Blocked by:** 02: Right-hand dock in Builder mode

**Status:** done

- [ ] A Workflow can be opened, and a new one created, from the switcher
- [ ] Add Step, Save and Delete Workflow are circles with accessible names and tooltips on hover and focus
- [ ] Delete asks for confirmation in place and deletes only after confirming
- [ ] The status pill shows unsaved changes and confirms saves
- [ ] The file-changed notice and Reload appear in the bar
- [ ] ⌘S / Ctrl+S saves; Esc closes the switcher and the delete confirmation
- [ ] The smoke test for creating and saving a Workflow is updated to the new controls (no new cases), and `npm run check` passes
