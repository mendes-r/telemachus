# Model Profiles and Connections

Decided in a design session on 2026-12-10; the lasting part is [ADR 0014](../../docs/adr/0014-model-profiles-in-the-workspace-connections-per-machine.md). Terms: **Model Profile** and **Connection** in GLOSSARY.md.

## Why

Every Step, and the Guide, has its own Provider and model dropdowns. Copilot with a business login needed `GH_HOST` exported in the shell: Subscription Providers read only the shell, never the Workspace `.env` (`src/cli.ts`), and there is no place to set it in Telemachus.

## What

- **Model Profiles**, in `.telemachus/model-profiles.yaml` (committed): each has `name`, `provider`, `model`. Only those three for now. The model may be free-typed ("Other…") for Providers without a model list. Names are unique within the Workspace, compared without regard to case, and may contain spaces. One is marked the Workspace default.
- A Step stores `model: <name>`. The Step and Guide dropdowns list Model Profiles only, shown as "fast — Copilot · gpt-5-mini", ending with "＋ New Model Profile…", which opens the settings view.
- **Connections**, in `~/.telemachus/settings.json` (this machine, all Workspaces): each Provider's non-secret connection values: Copilot `GH_HOST`, `OLLAMA_BASE_URL`, `AZURE_OPENAI_API_INSTANCE_NAME`, `AZURE_OPENAI_API_VERSION`. Keys and tokens are never stored there. The view shows whether each was found, and where.
- **One merged environment** for every Provider, Subscription ones included: the shell, then Connections, then the Workspace `.env`.
- **Settings view**: a gear icon in the top bar, in both modes. Two labelled sections: *Model Profiles (this Workspace, committed)* and *Connections (this machine only)*.
- **Guide**: keeps its choice per browser (`telemachus.guide.model` in localStorage), now a Model Profile name. Unusable Model Profiles can't be picked. The default is the first usable one.

## Rules

- Renaming a Model Profile rewrites every Step that names it, in every Workflow of the Workspace, in the same save. Deleting one is refused while any Step names it, and the refusal lists those Steps.
- New Steps get the Workspace default. With no Model Profiles yet, adding a Step opens the settings view.
- A Model Profile that can't be used on this machine (Provider not signed in, no key, model not offered) is shown with a warning and the reason. A Run naming it won't start, and it lists each unusable Model Profile with its reason.
- An uncommitted change to a Model Profile a Run uses makes it a Draft Run (a third `draftReason`, beside `workflow` and `skill`).
- A Run records, per Step, the Model Profile name and the Provider and model it resolved to at start.
- Context Bound rules (one Provider per bound, the warning on a model change, resuming a session when Provider and model match) compare resolved Provider and model, never names.

## Migration

Inline `model: { provider, name }` is still read, like `legacy-workflow.ts` does for old Output forms, but never written. On load, each distinct pair becomes a Model Profile named "<Provider label> · <model>" unless one with that Provider and model already exists, and its Steps name it. The Designer can rename or merge these before saving. Nothing is written until they save. The schema's `provider: anthropic` default goes away.

## Besides code

- `src/engine/shipped/guide-know-how.md`: the settings view, its two sections, the single model dropdown on a Step and in the Guide. Add a `##` section to `test/ui/guide-know-how.test.ts` `SECTIONS` if the settings view gets its own.
- README: the Providers section (keys and logins, where Connections are kept, the order sources are read in), and the files Telemachus keeps in the Workspace and in `~/.telemachus`. `demo/README.md` if the demo Workflow changes.
- `docs/subscription-providers.md`: Subscription Providers now read the Workspace `.env` and Connections.
