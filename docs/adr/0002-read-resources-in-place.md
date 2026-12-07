# Resources are read in place; only Workflows live in `.telemachus`

Telemachus is an extension of a Workspace, not a replacement for its layout. It reads AGENTS.md, skills and MCP configurations from wherever the Workspace's hosts expect them and never moves, rewrites or regenerates them. Only Workflow definitions, which no host has a convention for, are stored under `.telemachus`. Removing Telemachus leaves the Workspace fully working.

## Considered Options

- **Own a canonical format and compile it out to each host**: makes it easier to support many conventions, but it takes ownership of the user's files and locks them in.

## Narrowed by

[ADR 0009](0009-skills-written-in-place.md) lets Telemachus create and edit a skill's `SKILL.md` in place, only
when the Designer saves it from the editor. Every other Resource kind, and every other guarantee here (no moving,
converting, regenerating or renaming; no commits; the Workspace keeps working without Telemachus), still holds.
