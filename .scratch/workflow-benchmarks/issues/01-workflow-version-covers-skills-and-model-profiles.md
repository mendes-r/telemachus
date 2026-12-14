# A Workflow Version covers its skills and Model Profiles, and can be listed

Status: ready-for-agent

See [spec](../spec.md) and [ADR 0016](../../../docs/adr/0016-a-workflow-version-includes-its-skills-and-model-profiles.md). This is the engine side of versioning, which every later ticket builds on.

- [ ] A Run's Workflow Version is the newest commit that touched the Workflow file, a skill its Steps declare, or the Model Profiles file when a Model Profile its Steps name changed there.
- [ ] Runs recorded before this change keep their stored version.
- [ ] Performance groups Runs by the new identity, so Runs before and after a committed skill change are kept apart.
- [ ] A new engine query lists a Workflow's Workflow Versions, newest first. Each has its commit, message, date, and which of Workflow, skills or Model Profiles changed. It is served by a local-only server route.
- [ ] Tests at the engine seam cover:
  - a skill-only commit
  - a Model Profile repoint commit
  - a commit that touches an unrelated file
  - listing
  - Performance grouping
