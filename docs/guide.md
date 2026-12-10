# The Guide

The **Guide** is the help in Builder mode (see the [glossary](../GLOSSARY.md)). It only gives written instructions: it never changes a Workflow and is offered no tools. What it knows about the editor and about designing a Workflow is in [`guide-know-how.md`](../src/engine/shipped/guide-know-how.md), shipped with Telemachus. It is not a skill of your Workspace.

## Its model and its cost

It answers through a Model Profile, picked at the top of its panel. Until you pick one it uses the first that can be used on this machine; your browser remembers your choice. Any Provider a Step can use works, and its use is billed by that Provider (a [subscription Provider](subscription-providers.md) counts it against your subscription).

**Stop** ends the model call and keeps what had arrived. Your Provider may still bill what the call had used.

## What is sent to the Provider

With each question:

- the conversation so far;
- the open Workflow's draft, unsaved edits included, or, for a file that isn't a valid Workflow, why it isn't;
- the problems the editor lists for it, or that they have not been checked yet or couldn't be checked;
- the names and descriptions of your Workspace's skills and MCP tools, and the state of an MCP server that has none to list.

It is not sent AGENTS.md, other repository files or `.env` values. Some problems quote text from outside the Workflow: from an MCP config, or from the error of an MCP server or a Provider's runtime. The editor shows that text and the Guide is only told that the editor says why.

What you wrote in the draft or in those names and descriptions, and what an MCP server says its tools do, goes as it is, so keep secrets out of them.

To list the tools, a question starts your MCP servers as the Inventory does.

## What is kept

Telemachus keeps no record of a conversation. It is not a Run, it is left out of Performance, and nothing of it is traced (not to Langfuse, nor to LangSmith when your shell turns LangChain tracing on) or written to your Workspace.

It is held in the browser and ends, along with any answer still being written, when you switch to another Workflow or reload the page. A Workflow created under the name of one you deleted is another Workflow. Hiding the panel, visiting Run mode, opening the first Workflow and deleting the open one keep it.

On `claude-code`, Telemachus turns the SDK's session saving off. On `copilot`, the runtime holds the session under `~/.telemachus/copilot` while it answers, and Telemachus deletes it afterwards; if Telemachus is killed during an answer, it may stay there.

## In the demo

`make demo` has only a stand-in model, which says it can't really answer. A Guide on `claude-code` runs on your own Claude Code login.

## Not verified

The Guide has been exercised only against fakes and local stand-ins, not a real model or Provider.
