# 03: Create a skill from Builder mode

**What to build:** A **New skill** control under Skills in the Inventory band lets the Designer create a skill. They give a name and a description and choose one of the three skill locations (`.github/skills`, `.claude/skills`, `.agents/skills`). The default is the first location the Workspace already has, or `.agents/skills` if it has none. Telemachus writes `<location>/<name>/SKILL.md` and opens the new skill in the editor from 02. Nothing is committed.

**Blocked by:** 02

**Status:** resolved

- [x] **New skill** asks for the name, description and location, with the default described above.
- [x] The name must be lowercase letters, digits and hyphens. Anything else is refused, with the reason shown.
- [x] Create is refused, with the reason shown, when that folder already exists in the chosen location or a skill of that name exists in any of the three locations.
- [x] The new SKILL.md has frontmatter with `name` and `description` and an empty body. It shows in the Inventory and can be dragged onto a Step at once.
- [x] The new skill opens in **Details** for editing.
- [x] `guide-know-how.md` describes **New skill** and its fields with their on-screen labels, and the know-how test passes.
- [x] Tests cover creation, the default location and each refusal. `npm run check` and `npm run test:e2e` pass.
