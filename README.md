# TELEMACHUS

        ▄██▄
     ▄██▀

▄██▀
██▀
██▄
▀██▄
▀██▄
▀▀

Telemachus adds **enforced Workflows** to an AI Workspace: a git repository that already holds AI resources (`AGENTS.md`, skills, MCP servers). You draw a Workflow as Steps joined by Transitions, and Telemachus runs it itself, so the model cannot skip a Step or take a path you didn't draw. Each Step sees only the skills, tools and files you gave it. Each Run works on its own git branch, and its cost, Turns, retries and Eval scores are measured per Workflow Version. Telemachus reads your resources in place and never merges or pushes. See the [glossary](GLOSSARY.md) for the terms and [`docs/specs`](docs/specs) for the full spec.

## Try the demo

The demo needs no API keys. It uses a rule-based stand-in for the model over a throwaway copy of a sample Workspace.

```
make demo
```

Open <http://localhost:4300> (`PORT=... make demo` to change it). Pick the _Release notes_ Workflow in Builder mode, then start a Run in Run mode. Requires Node 22.12 or newer, and Node 24 or newer for the sample MCP servers, which are fetched with `npx` on first use. [`demo/README.md`](demo/README.md) walks through it.

## Use it on a real Workspace

1. **Build Telemachus once.** From this repository:

   ```
   npm install
   npm run build
   ```

2. **Prepare the Workspace.** It must be a git repository with at least one commit. Your existing `AGENTS.md`, skills and MCP configs are picked up where they are.

3. **Give Steps a model.** Each Step names a `provider` and a model. Choose one:
   - **A model API with your own key**, set in the environment or in the Workspace's `.env` file:
     - `anthropic`: `ANTHROPIC_API_KEY`
     - `openai`: `OPENAI_API_KEY`
     - `azure-openai`: `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_API_INSTANCE_NAME`, `AZURE_OPENAI_API_VERSION`
     - `ollama`: nothing, or `OLLAMA_BASE_URL`
   - In the editor, the Provider picker lists only these Providers, each labelled with how it is reached (`openai · API`, `claude-code · subscription (SDK)`). One that can't be used yet (no key in the Workspace, not signed in) is greyed out with the reason beside it; a Step that already names one still shows it. The list is read when the editor opens and when the window regains focus, and the server caches it for about 30 seconds; the Refresh button skips that cache. Not verified: the picker has been exercised only against fake hosts and in the e2e fixture, not against a real Claude Code or Copilot sign-in.
   - The model name is a select for every Provider that lists its models, with "Other…" opening free text for a model the list doesn't have yet. `anthropic` (`GET /v1/models` with your key), `openai` (`GET /v1/models` with your key), `ollama` (the models installed at `OLLAMA_BASE_URL`, default `http://localhost:11434`), `claude-code` and `copilot` list their models; `azure-openai` uses deployment names, so it stays free text. Listing generates nothing and costs nothing, and runs on the server, so keys never reach the browser. If a list can't be fetched within 5 seconds, the name is free text with a short status line. Switching Provider selects the new list's first model, or keeps the name if that list has it. Not verified: the real Anthropic, OpenAI and Ollama list calls (tests use fakes; no keys were used).
   - **A subscription you already have**, with no key: `claude-code` (sign in once by running `claude`) or `copilot` (`gh auth login`, or `copilot login`). They run only the model, with Telemachus's own tools, and the Workspace `.env` is never passed to them. Both are optional dependencies, so a Workflow that uses one reports how to install it if it is missing. Read [Subscription Providers](docs/subscription-providers.md) first: it says what is not verified yet.

4. **Start it from inside the Workspace:**

   ```
   cd /path/to/your/workspace
   node /path/to/telemachus/dist/cli.js
   ```

   It serves the UI on a free local port and opens your browser. Set `PORT` to fix the port, or `TELEMACHUS_NO_OPEN=1` to stop it opening the browser.

5. **Design a Workflow** in Builder mode. It is saved as `.telemachus/workflows/<name>.yaml`, next to your resources, and versioned with git like the rest. The [sample Workflow](demo/workspace/.telemachus/workflows/release-notes.yaml) shows the format.

6. **Run it** in Run mode: fill in the Run Inputs and start. The Run works on a branch named `telemachus/run-<id>` in its own worktree under `.telemachus/worktrees`. When it finishes, review the diff and merge the branch yourself with your usual git workflow.

Optional: set `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` to send traces to Langfuse over OpenTelemetry.

## Development

```
npm run check     # lint, typecheck, tests and build
npm run test:e2e  # browser smoke tests
```

Work is tracked as tickets in [`.scratch`](.scratch), and decisions are in [`docs/adr`](docs/adr).

## Licence

[MIT](LICENSE).
