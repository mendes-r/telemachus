# The settings view, and one Model Profile dropdown on a Step and in the Guide

Status: blocked by 01 and 02

See [spec](../spec.md).

- [ ] A gear icon in the top bar, in Builder mode and Run mode, opens the settings view. It has two sections: *Model Profiles (this Workspace, committed)* and *Connections (this machine only)*.
- [ ] Model Profiles: add, rename, delete (refusal lists the Steps), choose Provider and model (with "Other…"), mark the default, and see each one's usability and reason.
- [ ] Connections: edit each Provider's values, and see each Provider's status and where its key was found.
- [ ] `ModelFields` is replaced on a Step and in the Guide by one dropdown of Model Profiles ("fast — Copilot · gpt-5-mini"), ending with "＋ New Model Profile…". Unusable ones carry a warning. In the Guide they can't be picked.
- [ ] New Steps get the default. With no Model Profiles, adding a Step opens the settings view.
- [ ] After migrating a Workflow on load, the Designer sees the generated Model Profiles before saving.
- [ ] `guide-know-how.md` updated, and its test passes. `npm run test:e2e` passes.
