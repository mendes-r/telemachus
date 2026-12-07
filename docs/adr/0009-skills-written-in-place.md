# A skill may be written in place, only when the Designer saves it

[ADR 0002](0002-read-resources-in-place.md) made Resources read-only: Telemachus reads AGENTS.md, skills and MCP
configurations where the Workspace's hosts expect them, and never moves, rewrites or regenerates them. That held
while Telemachus only ran Workflows. Builder mode now lets a Designer edit a skill's instructions without leaving
the editor, the way they already edit a Workflow. A skill that can only be edited in a separate text editor is a
worse experience than the Workflow editor beside it, and nothing about enforcement depends on skills staying
read-only.

So Telemachus may create and edit a skill's `SKILL.md`, in the Workspace's own format, where it already lives.
This happens only when the Designer explicitly saves it in the editor, the same as a Workflow's own Save. Telemachus
still never moves, converts, regenerates, renames or deletes a skill, and still never commits on the Designer's
behalf. Removing Telemachus still leaves the Workspace fully working: the skills it touched are ordinary
`SKILL.md` files, unchanged in format and location.

This narrows ADR 0002's read-only rule for one Resource kind; it does not replace it. AGENTS.md and MCP
configurations stay read-only, as ADR 0002 says.

## Considered Options

- **Stay read-only, as ADR 0002 says.** Keeps the rule simple and uniform across every Resource kind, but a
  Designer who wants to tune a skill's wording has to leave Telemachus for a text editor, open the skill editor
  pattern no further than the Workflow editor next to it, and loses one of the editor's main advantages: trying a
  change and running it immediately.
- **Own a canonical format for skills, compiled out to each host's convention.** Would let Telemachus manage more
  than the frontmatter and body (for example a shared skill library across Workspaces), but it takes ownership of
  the user's files the way ADR 0002 explicitly rejected for all Resources, and would need a migration and an export
  step before a Designer could see or hand-edit the result.
- **Edit in place, in the Workspace's own format, only on explicit save.** Chosen: keeps every other guarantee of
  ADR 0002 (no ownership, no commits, works without Telemachus), while letting the editor do for skills what it
  already does for Workflows.

## Consequences

- A skill edited in Builder mode changes on disk immediately, uncommitted, the moment the Designer saves it: like a
  Workflow, it is the Designer's job to commit it.
- Because a Run reads skills from the working copy at start, not from a commit, an uncommitted skill a Step
  declares makes that Run a Draft Run (see the ticket that added this to Draft Run detection).
- Other Resource kinds (AGENTS.md, MCP configuration) are unaffected and stay read-only under ADR 0002.
