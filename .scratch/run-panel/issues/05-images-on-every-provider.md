# 05: Images in Answers work on every Provider, and never fail a Run

**What to build:** The **Operator** can answer with images whichever **Provider** the **Step** uses. When the model is known not to see images, attaching is disabled and says why. When a **Provider** refuses one, the **Step** goes on with the text alone and the feed says so.

**Blocked by:** 04

**Status:** resolved

- [x] Copilot is given images in the tool result; API Providers whose tool messages hold only text are given them in a message right after it (one adapter test each)
- [x] Attaching is disabled, with the reason, for a Copilot model that can't see images
- [x] A refused image is followed by one more try with the text alone and a note to the model; the Run goes on, and the feed says the image was not read (test)
- [x] Any other Provider error is reported as today, never mistaken for a refused image (test)
- [x] A Context Bound that moves to another Provider follows the same rules
- [x] `docs/subscription-providers.md` and the changelog say where images work
- [x] `npm run check` and `npm run test:e2e` pass

## What was found and decided

- Both hosts' real programs were run with no network against a local stand-in for the model (no login, no subscription). `docs/subscription-providers.md` says what was seen and what is still unverified. Nothing was run against a real Provider.
- Copilot's runtime writes every image to disk (`events.jsonl`) in every session, kept or not, until the session is deleted, and has no option against it. So all Copilot sessions now keep their files in Telemachus's memory (`sessionFs`), and nothing of them was found on disk.
- LangSmith, when the user's shell turns LangChain's tracing on, is not sent an API Provider's calls whose context holds an image. The other calls are traced as before.
- Can't be prevented: the Provider keeps what it is sent on its own terms, and a variable of the user's own that makes Claude Code or Copilot log or trace its messages would record images too.
- A refused image is recognised by known words, codes or places in the request, or by a 413 while the context holds an image. A refusal worded otherwise fails the Run with the Provider's error. The words were taken from the clients and bundled programs or assumed; Ollama's are assumed.
- Claude Code and Copilot already call again without the image for some refusals. The adapters report that; before this, Claude Code's own recovery would have failed the Run. For the others the engine goes on in a new session from the transcript. The Turn counts once either way.
- After its own recovery, Copilot sends the image again on the next Turn and is refused again: one refused call more for each later Turn of that session. Whether those are billed is not known.
- One Context Bound can't mix Providers (validation refuses it), so the criterion about moving to another Provider is met for a change of model within one. The rule is in the Turn loop and doesn't look at the Provider.
- A Copilot Step that may ask, in a Context Bound, now replays the context instead of resuming, as on Claude Code. Its sessions are in memory, so resuming could be allowed there; the one rule for every host was kept.
