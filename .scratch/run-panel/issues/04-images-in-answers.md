# 04: An Answer can hold images, on Claude Code

**What to build:** When a **Step** asks an **Operator Question**, the **Operator** drags, pastes or picks images into the answer box, sees them as thumbnails, removes any, and sends them with or without text. The **Step** sees them. This slice goes from the box to the model on one **Provider**; on the others attaching is disabled, saying it is not available there yet.

**Blocked by:** 01

**Status:** resolved

- [x] Images are added by drag, paste and a file button; dropping one elsewhere on the page does not leave Telemachus
- [x] PNG, JPEG, GIF and WebP, at most 5 of 5 MB each, checked by the page and the engine by content; a refusal says why beside the box, and the rest of the Answer is kept
- [x] Text is optional when there is an image; thumbnails and their remove buttons are named and work from the keyboard
- [x] The Step that asked is given the images, and again when it is retried or resumed in the same visit; later Steps of its Context Bound are too, and no other Step is (tests)
- [x] While the Run is unfinished the feed shows each image and opens it larger; afterwards it says how many there were
- [x] No image bytes reach the Run record, a checkpoint, a trace, a log or the worktree (test)
- [x] After a restart, a Step that runs again is told its earlier images are no longer available
- [x] The glossary's **Answer** says it can hold images, and ADR 0007 that an image grants nothing
- [x] `npm run check` and `npm run test:e2e` pass

## What was found and decided

- Claude Code (2.1.337, read in the bundled program, not seen in a real session) writes an image to disk in every session it keeps, and in none it doesn't. So a session that may hold an image is never kept or resumed: in a Context Bound, a Step that may ask on Claude Code, the Step after it, and later ones while the context holds an image, replay the transcript. That costs input tokens the resume would have saved, also when no image is given, because a session can't stop being kept part-way.
- What was sent to a real Claude Code session is untested: the smoke tests are opt-in. `docs/subscription-providers.md` lists what to confirm.
- The question's event says why its Answer can't hold images (`noImages`), so the page needs no other source for it.
- A Benchmark Case frozen from a Reference Run keeps an Answer's text only; a question answered with images alone is left out of what the Simulated Operator is briefed with.
