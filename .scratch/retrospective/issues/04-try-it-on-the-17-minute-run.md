# 04: Try it on the 17-minute PR Step

**What to build:** Nothing, unless it falls short: make a Retrospective of Run `a977a5d3-1707-4bec-b86b-d548f2e5e756`, with no question and then with "Why did PR take 17 minutes?", and adjust the shipped instructions. The record is only on the Designer's machine, and it uses their subscription: ask before running it.

**Blocked by:** 03

**Status:** ready-for-human

- [x] It finds the polling and the 120 s shell limit
- [x] It finds the missing `node_modules`
- [x] It finds that PR repeated the Implementer's checks without being told of them
- [x] It proposes a change to the PR Step or to what it is handed
- [ ] No finding is contradicted by the record

## Tried on 2026-12-24

Through a Claude Code Model Profile (`opus`): without a question, 4 Turns, 35 s and 2 findings; with it, 7 Turns, about 30 s and 4 findings. The Run's record was unchanged. Both found the main causes, and quoted text to replace that is in today's files. What fell short, and what the shipped instructions now say about it:

- Both proposed a new Output Field of the Implementer for PR to use, but PR gets only the reviewer's Output. They now say to follow the Transitions.
- One gave, as likely, that a background check was killed when its call ended. The log shows tests running after that. They now say to look for what speaks against a cause.
- Neither said that the external code reviewer never saw the change, though its Output says so. They now ask for that. (The Workflow has since given that Step a shell.)

The changed instructions have not been tried with a model yet, so the last criterion is open.
