# 01: Talk to the Guide

**What to build:** Builder mode gets a **Guide** (see the glossary): a fourth band in the right-hand dock, next to Workflows, Inventory and Details. The Designer picks a Provider and model for it, asks how to do something in the editor or how to design a Workflow, reads the answer, and follows up.

The Guide only gives instructions for the Designer to carry out. It never changes a Workflow, never clicks or highlights anything, and is offered no tools. It is not in Run mode; asked about Run mode, it says in a sentence where to go.

The Provider and model are picked as for a Step, with the same list, the same states and every Provider, subscriptions included. There is no default model. The browser remembers the choice; it is never written to a Workflow or the Workspace. A subscription Provider runs only the model, as for a Step (ADR 0006), and gets nothing from the Workspace's `.env`.

The conversation can be used with no Workflow open. It lasts until the Designer switches to a different Workflow or reloads the page. Creating the first Workflow, closing the dock band and visiting Run mode don't clear it.

A Guide conversation is not a Run: nothing about it appears in Performance, is traced or is written to disk.

It starts with basic know-how about the editor, kept in a Markdown file shipped with Telemachus. This is not a skill of the Workspace. Ticket 04 completes it. What the Guide knows about the open Workflow is ticket 03.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A Guide band in Builder mode, and none in Run mode
- [ ] No message can be sent until a Provider and model are picked; the choice survives a page reload
- [ ] A question gets an answer, and a follow-up is answered with the earlier messages in view
- [ ] Works for an API Provider and for a subscription Provider (both against fakes), with no tools offered
- [ ] Works with no Workflow open; the conversation is kept or cleared as described above
- [ ] A missing key, a missing sign-in, a reached subscription limit or a failed model call is shown in the panel, and the Designer can try again
- [ ] No Run record, trace or file results from a conversation, and no Workflow draft is changed by one
- [ ] The know-how reaches the model from the Markdown file and is included in a built Telemachus
- [ ] In `make demo`, the stand-in model says it can't really answer
- [ ] README says what the Guide is and that its use is billed by the chosen Provider
- [ ] `npm run check` and `npm run test:e2e` pass
