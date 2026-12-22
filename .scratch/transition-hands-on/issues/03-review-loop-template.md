# 03: The Review loop template hands on the draft

**What to build:** Fix the shipped Review loop. Its `finish` **Step** is told to present the approved draft but receives only `verdict` and `feedback`, because only `review` leads to it. On `revise`, `draft` receives the feedback without its previous text.

`review` also outputs the `draft`, unchanged. `pass` hands on `draft`; `revise` hands on `draft` and `feedback`. A **Context Bound** would avoid copying the draft, but the reviewer would then see how it was made and be less independent.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] A test with a scripted model shows `finish` receives the draft and not the feedback
- [ ] The same test shows `draft`, on `revise`, receives its previous draft and the feedback
- [ ] The instructions of `review` and `draft` say what to do with the draft they are given
- [ ] `npm run check` passes
