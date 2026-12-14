# Security

## Reporting a vulnerability

Please report it privately through **Report a vulnerability** on the repository's Security tab on GitHub, not in a public issue. Include the version (`telemachus --version`), what you did and what happened.

## What Telemachus can reach

Telemachus runs on your machine, as you, with your permissions. Know what you give it:

- **The server** listens on `127.0.0.1` only. It refuses a request addressed to any other hostname, and a change sent by a page on another site ([ADR 0013](docs/adr/0013-only-the-local-page-drives-the-server.md)). Any program running as you on the same machine can still use it.
- **A Run** works on its own branch, in a worktree under `.telemachus/worktrees`. It never merges or pushes. The file tools are limited to that worktree and to the Step's path patterns.
- **The shell tool** is off unless a Step grants it. It starts in the Run's worktree, but it is **not a sandbox**: a command can read and write anything you can, use the network, and read your environment. Grant it only to Steps whose instruction and inputs you trust. Containerised Runs are planned, not built.
- **Benchmark Trials** run their shell commands in the operating system's sandbox ([Trial Confinement](docs/benchmarks.md#trial-confinement), which lists what it doesn't hold). Their MCP servers and Graders are not confined, and an unconfined Benchmark Run confines nothing.
- **MCP servers** a Step uses are started as your processes, with the secrets you give them in the environment or the Workspace's `.env`.
- **Providers** receive what a Step sends: its instruction, your `AGENTS.md`, its skills, the Outputs it is given, and what its tools read. The Guide also sends the open Workflow draft and your skill and MCP tool names ([The Guide](docs/guide.md)). API keys come from the environment or the Workspace's `.env`, never from a Workspace's `.telemachus` or from `~/.telemachus/settings.json`, which holds only addresses and names. The `.env` file reaches every Provider, Subscription Providers (`claude-code`, `copilot`) included: variables that would change their billing or model, or point them at another API address, are stripped, but others pass through. Among those are `GH_HOST`, which changes where Copilot signs in; `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR` and `COPILOT_GITHUB_TOKEN`, which change the login used; a proxy; and `NODE_OPTIONS`. Check the `.env` of a repository you did not write.
- **Run records and transcripts** stay in the git-ignored Run store under `.telemachus` until you delete the Run.
- **Langfuse** receives traces only if you set the `LANGFUSE_*` keys.

## Supported versions

Before 1.0, only the latest release gets fixes.
