# 05: Images in Answers work on every Provider, and never fail a Run

**What to build:** The **Operator** can answer with images whichever **Provider** the **Step** uses. When the model is known not to see images, attaching is disabled and says why. When a **Provider** refuses one, the **Step** goes on with the text alone and the feed says so.

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] Copilot is given images in the tool result; API Providers whose tool messages hold only text are given them in a message right after it (one adapter test each)
- [ ] Attaching is disabled, with the reason, for a Copilot model that can't see images
- [ ] A refused image is followed by one more try with the text alone and a note to the model; the Run goes on, and the feed says the image was not read (test)
- [ ] Any other Provider error is reported as today, never mistaken for a refused image (test)
- [ ] A Context Bound that moves to another Provider follows the same rules
- [ ] `docs/subscription-providers.md` and the changelog say where images work
- [ ] `npm run check` and `npm run test:e2e` pass
