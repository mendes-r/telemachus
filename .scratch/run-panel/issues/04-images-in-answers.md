# 04: An Answer can hold images, on Claude Code

**What to build:** When a **Step** asks an **Operator Question**, the **Operator** drags, pastes or picks images into the answer box, sees them as thumbnails, removes any, and sends them with or without text. The **Step** sees them. This slice goes from the box to the model on one **Provider**; on the others attaching is disabled, saying it is not available there yet.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Images are added by drag, paste and a file button; dropping one elsewhere on the page does not leave Telemachus
- [ ] PNG, JPEG, GIF and WebP, at most 5 of 5 MB each, checked by the page and the engine by content; a refusal says why beside the box, and the rest of the Answer is kept
- [ ] Text is optional when there is an image; thumbnails and their remove buttons are named and work from the keyboard
- [ ] The Step that asked is given the images, and again when it is retried or resumed in the same visit; later Steps of its Context Bound are too, and no other Step is (tests)
- [ ] While the Run is unfinished the feed shows each image and opens it larger; afterwards it says how many there were
- [ ] No image bytes reach the Run record, a checkpoint, a trace, a log or the worktree (test)
- [ ] After a restart, a Step that runs again is told its earlier images are no longer available
- [ ] The glossary's **Answer** says it can hold images, and ADR 0007 that an image grants nothing
- [ ] `npm run check` and `npm run test:e2e` pass
