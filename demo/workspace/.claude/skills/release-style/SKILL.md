---
name: release-style
description: House style for Acme release notes
---
- Title is `# Acme CLI <version>`.
- Sections in this order: `## Highlights`, `## Breaking changes`, `## Fixes`.
- Every release lists breaking changes, even if the answer is "None".

To check a draft, run the `check-sections.sh` script with the whole draft as its
one argument. It exits 1 and names each missing section.
