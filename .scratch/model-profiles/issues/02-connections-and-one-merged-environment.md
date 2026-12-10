# Connections on this machine, and one environment for every Provider

Status: resolved

See [spec](../spec.md). Independent of 01.

- [x] `~/.telemachus/settings.json` holds per-Provider Connection values (non-secret only): Copilot `GH_HOST`, `OLLAMA_BASE_URL`, `AZURE_OPENAI_INSTANCE_NAME`, `AZURE_OPENAI_API_VERSION`. A key or token is refused, never stored.
- [x] Every Provider, `claude-code` and `copilot` included, gets the merged environment: the shell, then Connections, then the Workspace `.env`. The overrides each host strips today are still stripped.
- [x] `GET /api/providers` reports, for each value a Provider needs, whether it was found and where (shell, this machine, Workspace `.env`), never the secret itself.
- [x] A test shows `GH_HOST` set only in Connections, or only in the Workspace `.env`, reaching the Copilot host and its `gh auth token` call.
- [x] README and `docs/subscription-providers.md` updated.

## Notes

The Azure instance name is `AZURE_OPENAI_API_INSTANCE_NAME`, the variable Telemachus already reads, not `AZURE_OPENAI_INSTANCE_NAME` as written above.
