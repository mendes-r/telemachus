# Model Profiles live in the Workspace, Connections on each machine

A Step used to store its Provider and model inline, and whatever a Provider needed to be reached (a Copilot enterprise host, an Ollama address) came only from the shell, or for API Providers also from the Workspace `.env`. Choosing a model on every Step and in the Guide was repetitive, and a Copilot business login needed `GH_HOST` exported before starting Telemachus. We split the two: a **Model Profile** (a name for one model of one Provider) is defined once in the Workspace, in `.telemachus/model-profiles.yaml`, committed beside the Workflows, and Steps and the Guide name it; a **Connection** (how this machine reaches a Provider) is kept per machine in `~/.telemachus/settings.json`. A name therefore means the same model for every teammate and every Run of a Workflow Version, while sign-in hosts and addresses, which differ between people, never enter the Workspace.

Every Provider, Subscription ones included, reads one merged set of values: the shell first, then this machine's Connections, then the Workspace `.env`. Secrets stay in the shell or `.env`; the settings file holds no keys or tokens.

## Considered Options

- **Everything per machine** (names and connections in `~/.telemachus`): simplest to build, but a committed Workflow naming "fast" would break or silently change model on another machine, and one Workflow Version could run different models, which defeats comparing performance between Versions.
- **Everything in the Workspace**: commits one person's enterprise host or local addresses for the whole team.
- **Keep Provider and model on each Step, with a shared default**: removes no repetition once Steps differ, and still leaves Subscription Providers without a place for their connection values.
- **Secrets in the settings file or the OS keychain**: plain text in the home directory is worse than today's `.env`; the keychain is left for later.

## Consequences

- Changing what a Model Profile points to changes every Workflow that names it, as one committed change; an uncommitted change to a Model Profile a Run uses makes it a Draft Run. A Run records both the name and the Provider and model it resolved to, so history survives a renamed or repointed Model Profile.
- Rules that compare models, such as a Context Bound's one-Provider rule and its warning on a model change, compare what Model Profiles resolve to, not their names.
- Subscription Providers now read the Workspace `.env`, which they ignored before.
