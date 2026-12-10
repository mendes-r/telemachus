# Steps name a Model Profile defined in the Workspace

Status: ready-for-agent

See [spec](../spec.md). This is the engine side: the schema, loading, saving, migration, validation and the Run record. The UI keeps working through a temporary adapter, or lands with 03.

- [ ] `.telemachus/model-profiles.yaml` is read and written: `name`, `provider`, `model`, one marked default. Names are unique, compared without regard to case.
- [ ] A Step's `model` is a Model Profile name. Inline `{ provider, name }` is read and migrated on load (spec, Migration), never written. The `anthropic` default is gone.
- [ ] Validation: an unknown name is an error. An unusable Model Profile is an error that names it and gives the reason. Context Bound rules compare resolved Provider and model.
- [ ] Renaming rewrites every Workflow that names the Model Profile, in one save. Deleting is refused while it is in use, listing the Steps.
- [ ] A Run records, per Step, the name and the resolved Provider and model. An uncommitted Model Profile change used by the Run makes it a Draft (`draftReason: "model-profile"`).
- [ ] Tests cover migration, renaming, deleting while in use, the Draft reason, and a bound whose Steps use two names for the same model.
