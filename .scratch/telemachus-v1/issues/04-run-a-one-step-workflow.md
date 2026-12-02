# 04: Run a one-Step Workflow

**What to build:** A Designer hand-writes a Workflow under `.telemachus/workflows/` with one Step (instruction, model) and declared Run Inputs. In Run mode, the Operator sees the list of Workflows, picks this one, fills in a form generated from its Run Inputs, and starts a Run. The Step receives the Workspace Context and the Run Inputs, runs on the chosen model provider (Anthropic by default; OpenAI, Azure OpenAI and Ollama supported; keys from the environment or `.env`), and the Run view shows its activity and Output live. The Run is stored in the Run store under `.telemachus/runs/` (git-ignored) and appears in Run history. This establishes the Workflow schema, the graph interpreter and the Step runner in their smallest form.

**Blocked by:** 01: Walking skeleton

**Status:** resolved

- [x] The Workflow file is validated against a shared schema; Run mode lists the Workflows in the Workspace
- [x] The Run Inputs form is generated from the Workflow's declared Run Inputs and enforces their types
- [x] The Step receives the Workspace Context and the Run Inputs
- [x] Model provider and model are chosen per Step; a missing key produces a clear message before the Run starts
- [x] The Run view streams the Step's model activity and Output live
- [x] Runs are persisted, `.telemachus/runs/` is git-ignored, and Run history lists past Runs with status and Inputs
- [x] No secrets are written under `.telemachus`
- [x] Engine tests drive a full Run with the scripted fake model

## Comments

Implemented and merged on `integration/telemachus-v1`; code review fixes in `fix/code-review`.
