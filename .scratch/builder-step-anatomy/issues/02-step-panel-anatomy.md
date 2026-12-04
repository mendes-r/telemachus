# 02: The Step panel shows the body, then folded sections

**What to build:** Spec section "Step panel". Skills and Tools keep their current controls, placed between the body and the sections; ticket 03 replaces them. Read [docs/specs/0002-builder-step-anatomy.md](../../../docs/specs/0002-builder-step-anatomy.md), including Scope, Testing and Out of Scope; GLOSSARY.md fixes the words.

**Blocked by:** 01

**Status:** resolved

- [x] Body first: Name (the Step id), model (provider and name), instruction; then Skills, then Tools
- [x] Closed sections Output, Reads, Limits, Evals, each with a one-line summary of its value
- [x] A section with a validation problem opens itself
- [x] A new Step has an empty instruction, reported as a validation problem
- [x] Plain field labels; explanatory paragraphs removed (spec "Words")

## Comments

- `panels.tsx`: the body, then `<section aria-label="Skills">` and `<section aria-label="Tools">` (class `step-part`), then four `Section`s (`<details>`) keyed by Step position, so a rename keeps them open and selecting another Step closes them.
- `form-state.ts`: `draftProblems` checks the draft against the file schema as it is typed and replaces the server's `invalid-file` problems; `sectionsWithProblems` says which section holds each. The canvas gets the same list, so a Step with an empty instruction is marked there too.
- For ticket 03: replace the contents of the two `step-part` sections. The "Granting a skill means trusting its scripts" paragraph is deliberately still there until it can go into the opened skill row. The File tools legend is now "Files and shell". The empty-slot hints are not done.
- In e2e, `stepName`, `section` and `unfold` are the helpers for the Name field and the folded sections.
- The starter Step of a newly created Workflow still says "Describe what this Step should do.": it comes from the engine, which this work does not change.
- Open: a file with an empty instruction fails the schema, so a Workflow saved with an unfilled Step opens as "not a valid Workflow" after a reload and has to be fixed in the file. This was already so for a cleared instruction, but a Step added in Builder mode now starts that way. Fixing it needs an engine change or a decision about saving.
- `test/server/approvals-api.test.ts` once raised an unhandled ENOENT during `npm run check`; the next run was clean. No server code changed.
