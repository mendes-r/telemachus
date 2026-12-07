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

The demo needs no API keys. It uses a rule-based stand-in for the model over a throwaway copy of a sample Workspace. The Provider picker also offers `claude-code`; a Step or a Guide that uses it runs on your own Claude Code login, not on the stand-in model. On any other Provider the Guide only gets the stand-in, which says it can't really answer.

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
   - In the editor, the Provider picker lists only these Providers, each labelled with how it is reached (`openai · API`, `claude-code · subscription (SDK)`). One that can't be used yet (no key, not signed in) is greyed out with the reason; a Step that already names one still shows it. Caching and the Refresh button are in [docs/subscription-providers.md](docs/subscription-providers.md#the-provider-and-model-pickers).
   - The model name is a select for `anthropic`, `openai`, `ollama`, `claude-code` and `copilot`, with "Other…" for free text; `azure-openai` uses deployment names, so it stays free text. Listing costs nothing and runs on the server, so keys never reach the browser. OpenAI's list is shown unfiltered and may include models that are not chat models: pick one you know is a chat model. Timeouts and fallbacks are in [docs/subscription-providers.md](docs/subscription-providers.md#the-provider-and-model-pickers). Not verified: the pickers have been exercised only against fakes, not real Anthropic, OpenAI, Ollama, Claude Code or Copilot.
   - **A subscription you already have**, with no key: `claude-code` (sign in once by running `claude`) or `copilot` (`gh auth login`, or `copilot login`). They run only the model, with Telemachus's own tools, and the Workspace `.env` is never passed to them. Both are optional dependencies, so a Workflow that uses one reports how to install it if it is missing. Read [Subscription Providers](docs/subscription-providers.md) first: it says what is not verified yet.

4. **Start it from inside the Workspace:**

   ```
   cd /path/to/your/workspace
   node /path/to/telemachus/dist/cli.js
   ```

   It serves the UI on a free local port and opens your browser. Set `PORT` to fix the port, or `TELEMACHUS_NO_OPEN=1` to stop it opening the browser.

   From a checkout of Telemachus, `make run /path/to/your/workspace` builds and does the same (`make run REPO=...` if the path has spaces). Checked by running it on a Telemachus checkout, and on a path that is not a git repo for its error message.

5. **Design a Workflow** in Builder mode. It is saved as `.telemachus/workflows/<name>.yaml`, next to your resources, and versioned with git like the rest. The [sample Workflow](demo/workspace/.telemachus/workflows/release-notes.yaml) shows the format.

6. **Run it** in Run mode: pick the Workflow and press the green triangle beside its name, which asks for any Run Inputs first. A panel on the right follows each Step as it works; answer its questions and approve Outputs there. The Run works on a branch named `telemachus/run-<id>` in its own worktree under `.telemachus/worktrees`. When it finishes, review the diff (under _Changes_ in the panel) and merge the branch yourself with your usual git workflow.

Optional: set `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` to send traces to Langfuse over OpenTelemetry.

## The Guide

Builder mode has a **Guide** band: ask it how to do something in the editor or how to design a Workflow. It only gives instructions for you to carry out: it never changes a Workflow and has no tools. Pick a Provider and model for it first; there is no default, and your browser remembers the choice. Any Provider above works, and **its use is billed by the Provider you choose** (a subscription Provider counts it against your subscription). Its answer appears as it is written. **Stop** ends the model call and keeps what had arrived (Ollama is only cut off at its next word), and your Provider may still bill what the call had used. Telemachus keeps no record of the conversation: it is not a Run, nothing of it is traced or written to your Workspace, and it ends, along with any answer still being written, when you switch to another Workflow or reload the page. What it knows about the editor and about designing a Workflow is in [`guide-know-how.md`](src/engine/shipped/guide-know-how.md).

**With each question, the chosen Provider is sent** the open Workflow's draft (unsaved edits included), the problems the editor lists for it, and the names and descriptions of your Workspace's skills and MCP tools. It is not sent AGENTS.md, other repository files or `.env` values, and when an MCP server fails to start, its error text is left out. Whatever you wrote in the draft or in those descriptions goes as it is, so keep secrets out of them. To list the tools, a question starts your MCP servers as the Inventory does.

Not verified: the Guide has been exercised only against fakes, not a real model.

## Development

```
npm run check     # lint, typecheck, tests and build
npm run test:e2e  # browser smoke tests
```

Work is tracked as tickets in [`.scratch`](.scratch), and decisions are in [`docs/adr`](docs/adr).

## Licence

[MIT](LICENSE).
