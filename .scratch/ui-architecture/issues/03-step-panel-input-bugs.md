# 03: Step panel inputs that swallow edits

**What to build:** Small bugs in `src/ui/editor/panels.tsx`.

- The Step id input silently rejected any keystroke that would leave the id empty or a duplicate, so you couldn't clear the field and type a new id. It now keeps what you type, applies the rename once the id is valid, says why while it isn't, and puts the Step's real id back when you leave the field.
- The Eval type `<select>` had `onChange={() => undefined}`. `judge` is the only Eval type, so it was a misleading control rather than a broken one. It is plain text now. A dropdown can return when a second type exists.
- The JSON-schema textarea kept the text last typed for any Step, so selecting another JSON-output Step showed the first one's schema. What is typed now belongs to the Step it was typed for.

**Blocked by:** none

**Status:** open (Eval id remains)

- [x] A Step id can be cleared and retyped; an empty or duplicate id shows why it isn't applied
- [x] A rename still moves the selection to the new id
- [x] The Eval type control no longer pretends to be changeable
- [x] Each Step shows its own JSON schema
- [x] Covered by e2e cases (the repo has no component test setup)
- [ ] The Eval id input has the same silent-drop pattern (`e.target.value && !step.evals.some(...)`), and each Eval's `key` is its id, so a valid rename remounts the row and the field loses focus after one keystroke. Give it the same treatment as the Step id.

## Comments

Found by the architecture review. The Step id and JSON-schema text are fixed in one commit; local field state is tied to the Step it was typed for rather than keyed by Step, because a rename moves the selection to the new id and a key change would remount the field and drop focus.
