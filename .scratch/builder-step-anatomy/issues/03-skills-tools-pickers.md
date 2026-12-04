# 03: Skills and Tools are attached through pickers

**What to build:** Spec sections "Skills", "Tools" and "Pickers", plus the short empty-slot hints from "Adding a Step" and "Words". Read [docs/specs/0002-builder-step-anatomy.md](../../../docs/specs/0002-builder-step-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 02

**Status:** resolved

- [x] Only attached skills and Tools are listed, each list with a [+]
- [x] Each skill appears once, with a switch Always loaded / On demand; a new one is Always loaded
- [x] Skills with Skill Scripts are marked "has scripts · trusted code" on row and picker; the opened row lists them and explains the trust; they appear nowhere else
- [x] One Tools list: MCP tools (with server), file access (Read files or Read and write, path limits), Shell
- [x] Missing or conflicting skills and missing tools are marked and removable
- [x] Searchable picker; rows show name and one line, opening shows description, contents, path; conflicts and MCP servers needing setup or failed show a reason; updates live
- [x] Each empty slot has one short hint
- [x] Playwright: add a skill and a Tool through the pickers, switch a skill to On demand

## Comments

- `step-resources.tsx` holds the Skills and Tools parts, `picker.tsx` the [+] picker and the openable row (`RowText`), `pickers.ts` the options (now with content, paths, conflict paths and tool descriptions). `toggleSkill` became `setSkill(wf, stepId, name, "required" | "available" | undefined)`.
- The switch is two radios, Always loaded / On demand. A file that names a skill both ways shows once, as Always loaded.
- A conflicting skill can still be added from the picker, marked with the reason, as the checkboxes allowed before. MCP servers that aren't available are rows with the reason and no Add.
- The picker closes after one add. Removing a row does not move focus anywhere in particular.
- Fixed the trap from ticket 02, in the UI only: while any Step has an empty instruction, Save is disabled (Cmd+S too, in `useWorkflowDocument.save`) and the action bar says which Step. The rule is `saveBlocker` in `form-state.ts`. Other schema failures (an empty model name or Eval rubric) still save, "with problems". A consequence: a Workflow with an unfilled new Step can't be saved at all until it is filled or removed, and there is no control to remove a Step other than the canvas's delete key.
- The e2e fixture Workspace now has skills `lint` and `release` (with a Skill Script) and MCP servers `demo` (echo, search) and `locked` (needs setup).
- For ticket 05: `skillOptions(inventory)[].scripts` says which chips need the script marker. The canvas box still lists skills in Required-then-Available order and shows MCP tools only, not file access or Shell. The panel parts are the sections labelled "Skills" and "Tools" (`section.step-part`), the targets for a chip-row click.
