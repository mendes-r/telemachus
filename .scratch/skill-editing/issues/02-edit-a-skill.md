# 02: Edit a skill from Builder mode

**What to build:** In Builder mode, clicking a skill in the Inventory opens it in **Details**. The Designer edits its name, description and Markdown body, then saves the skill with its own Save, separate from the Workflow's Save. The skill's SKILL.md is rewritten in place in the Designer's working copy and never committed. The Inventory refreshes and the next Run uses the new content. This is Builder mode only: Run mode is unchanged.

**Blocked by:** 01

**Status:** resolved

- [x] Clicking a skill in the Inventory opens a skill editor in **Details** with name, description and body. The body is a plain monospaced text area with no preview or toolbar.
- [x] Saving rewrites only the `name:` and `description:` frontmatter lines and the body. Every other frontmatter line is kept byte for byte.
- [x] A skill whose name or description is a multi-line YAML value opens read-only, with a note to edit it in a text editor.
- [x] Changing the name doesn't rename the skill's folder.
- [x] Nothing is committed. The Inventory shows the change, and a Run started afterwards uses the new content.
- [x] Other files in the skill's folder are listed read-only and never touched.
- [x] If the file changes on disk while there are unsaved edits, **Reload from file** appears and saving overwrites. With no unsaved edits, the new content loads by itself. This is the same behaviour as Workflows.
- [x] Leaving a skill with unsaved edits (opening another skill, a Step, another Workflow) asks first whether to discard the changes.
- [x] A skill defined in more than one place opens the copy that was clicked. **Details** shows every path and notes that the other copies aren't changed.
- [x] No delete and no rename of skills.
- [x] The Inventory band in `guide-know-how.md` no longer says skills are added only in the Workspace's own files. It describes editing with its on-screen labels in bold, and a new `##` section is added to the know-how test's `SECTIONS`.
- [x] Engine tests cover the save path (kept frontmatter, read-only multi-line case) and UI tests cover open, save, reload and discard. `npm run check` and `npm run test:e2e` pass.
