# TELEMACHUS

        ▄██▄
     ▄██▀

▄██▀
██▀
██▄
▀██▄
▀██▄
▀▀

Telemachus adds **enforced Workflows** to an AI Workspace: a git repository that already holds AI resources (`AGENTS.md`, skills, MCP servers). The idea is simple: **the graph decides, the model works.** You draw a Workflow as Steps joined by Transitions, and Telemachus runs it itself, as a fixed state machine on LangGraph, so the model cannot skip a Step, take a path you didn't draw, or get past a Guard by claiming it is done. Each Step is just a model with an instruction and the skills, tools and files you gave it. It is not a sub-agent: no model starts, briefs or judges another, and none picks the next Step. Each Run works on its own git branch, and its cost, Turns and retries are measured per Workflow Version. Telemachus reads your resources in place and never merges or pushes. See the [glossary](GLOSSARY.md) for the terms and [`docs/specs`](docs/specs) for the full spec.

## Try the demo

The demo needs no API keys. It uses a rule-based stand-in for the model over a throwaway copy of a sample Workspace. The Provider picker also offers `claude-code`; a Step or a Guide that uses it runs on your own Claude Code login, not on the stand-in model. On any other Provider the Guide only gets the stand-in, which says it can't really answer.

```
make demo
```

Open <http://localhost:4300> (`PORT=... make demo` to change it). Pick the _Release notes_ Workflow in Builder mode, then start a Run in Run mode. Requires Node 22.12 or newer, and Node 24 or newer for the sample MCP servers, which are fetched with `npx` on first use. [`demo/README.md`](demo/README.md) walks through it.

## Use it on a real Workspace

1. **Get Telemachus.** It needs Node 22.12 or newer.
   - From npm: `npx telemachus` runs the latest release with nothing to install first. Not yet: no version has been published to npm, so use a checkout for now.
   - From a checkout of this repository: `npm install`, then `npm run build`.

2. **Prepare the Workspace.** It must be a git repository with at least one commit. Your existing `AGENTS.md`, skills and MCP configs are picked up where they are.

3. **Give Steps a model.** Each Step names a `provider` and a model. Choose one:
   - **A model API with your own key**, set in the environment or in the Workspace's `.env` file:
     - `anthropic`: `ANTHROPIC_API_KEY`
     - `openai`: `OPENAI_API_KEY`
     - `azure-openai`: `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_API_INSTANCE_NAME`, `AZURE_OPENAI_API_VERSION`
     - `ollama`: nothing, or `OLLAMA_BASE_URL`
   - In the editor, the Provider picker lists only these Providers, each labelled with how it is reached (`openai · API`, `claude-code · subscription (SDK)`). One that can't be used yet (no key, not signed in) is greyed out with the reason; a Step that already names one still shows it. Caching and the Refresh button are in [docs/subscription-providers.md](docs/subscription-providers.md#the-provider-and-model-pickers).
   - The model name is a select for `anthropic`, `openai`, `ollama`, `claude-code` and `copilot`, with "Other…" for free text; `azure-openai` uses deployment names, so it stays free text. Listing costs nothing and runs on the server, so keys never reach the browser. OpenAI's list is shown unfiltered and may include models that are not chat models: pick one you know is a chat model. Timeouts and fallbacks are in [docs/subscription-providers.md](docs/subscription-providers.md#the-provider-and-model-pickers). Not verified: the pickers have been exercised only against fakes, not real Anthropic, OpenAI, Ollama, Claude Code or Copilot.
   - **A subscription you already have**, with no key: `claude-code` (sign in once by running `claude`) or `copilot` (`gh auth login`, or `copilot login`). They run only the model, with Telemachus's own tools, and the Workspace `.env` is never passed to them. Both are optional dependencies, so a Workflow that uses one reports how to install it if it is missing. Read [Subscription Providers](docs/subscription-providers.md) first: it says what is not verified yet. Steps that share a Context Bound (step 5) must all use one Provider.

4. **Start it from inside the Workspace:**

   ```
   cd /path/to/your/workspace
   npx telemachus                               # once published to npm
   node /path/to/telemachus/dist/cli.js         # from a checkout
   ```

   It serves the UI on a free local port and opens your browser. You can name the Workspace instead of changing into it (`telemachus /path/to/your/workspace`), and `--help` lists the options. Set `PORT` to fix the port, or `TELEMACHUS_NO_OPEN=1` to stop it opening the browser. It refuses to start on a folder that is not a git repository with a commit, and says why.

   From a checkout, `make run /path/to/your/workspace` builds and does the same (`make run REPO=...` if the path has spaces). Checked by running it on a Telemachus checkout, and on a path that is not a git repo for its error message.

5. **Design a Workflow** in Builder mode. It is saved as `.telemachus/workflows/<name>.yaml`, next to your resources, and versioned with git like the rest. The [sample Workflow](demo/workspace/.telemachus/workflows/release-notes.yaml) shows the format.

   By default a Step starts from your `AGENTS.md`, its own instruction and skills, and the Outputs of the Steps that lead to it. To let connected Steps share one model context, so a later Step continues from what an earlier one read, did and said, select the Steps on the canvas and choose **Share context**: a dashed box (a Context Bound) is drawn around them, and the Run graph draws it too. It works on every Provider, but all Steps of one bound must use the same Provider. Telemachus keeps the bound's transcript with the Run (in the git-ignored Run store, deleted with the Run); `claude-code` and `copilot` resume their own session when the model is unchanged, and otherwise it is replayed, so a Step whose model differs from the one before it is warned about in Builder mode. The bound is saved in the Workflow file as `contextBounds`. See [ADR 0010](docs/adr/0010-telemachus-owns-the-context-of-a-context-bound.md) and [Context Bounds on a subscription Provider](docs/subscription-providers.md#context-bounds-resuming-a-kept-session), which says what is not verified: bounds have been checked against scripted models and fake hosts only, not a real Provider.

6. **Run it** in Run mode: pick the Workflow and press the green triangle beside its name, which asks for any Run Inputs first. A panel on the right follows each Step as it works; answer its questions and approve Outputs there. The Run works on a branch named `telemachus/run-<id>` in its own worktree under `.telemachus/worktrees`. When it finishes, review the diff (under _Changes_ in the panel) and merge the branch yourself with your usual git workflow.

Optional: set `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` to send traces to Langfuse over OpenTelemetry.

## The Guide

Builder mode has a **Guide** panel on the right (open it with the tab on that edge): ask it how to do something in the editor or how to design a Workflow. It only gives instructions for you to carry out: it never changes a Workflow and has no tools. Pick a Provider and model for it first. **Its use is billed by the Provider you choose** (a subscription Provider counts it against your subscription).

**With each question, the chosen Provider is sent** the open Workflow's draft (unsaved edits included), the problems the editor lists for it, and the names and descriptions of your Workspace's skills and MCP tools. Keep secrets out of what you write in those.

More, including what is left out and what is kept: [The Guide](docs/guide.md). Not verified: the Guide has been exercised only against fakes, not a real model.

## Development

```
npm run check     # lint, typecheck, tests and build
npm run test:e2e  # browser smoke tests
npm run smoke:packed  # install the packed tarball in an empty folder and start it
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the rest, [SECURITY.md](SECURITY.md) says what Telemachus can reach and how to report a vulnerability, and [Releasing](docs/releasing.md) says how a version is published. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

Open work is tracked as tickets in [`.scratch`](.scratch) (a finished feature's folder is deleted; `git log` keeps it), and decisions are in [`docs/adr`](docs/adr).

Agent skills are not all versioned: `.gitignore` tracks only the ones this workflow uses under `.claude/skills`. Install the rest from [`skills-lock.json`](skills-lock.json) with the skills CLI (not verified here).

## Licence

[MIT](LICENSE).
