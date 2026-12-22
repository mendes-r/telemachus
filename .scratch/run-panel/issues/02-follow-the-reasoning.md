# 02: The Operator can follow the model's reasoning

**What to build:** While a model reasons, the **Operator** reads all of it as it streams, at its place in the feed. When the model moves on it folds to one line, "Reasoning", which opens again for as long as the page stays on the **Run**. It is read and then discarded: nothing is saved, and a reload loses it.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Streaming reasoning is shown in full, and the panel follows it unless the Operator has scrolled away
- [ ] It folds when anything else happens, unless the Operator opened it, and several blocks in one Step each keep their place
- [ ] Tool calls on either side of a block are not folded together across it
- [ ] Reasoning already shown is still there, in place, after an approval, a rejection, a resume and an Answer
- [ ] The saved Run record holds no reasoning (test)
- [ ] The fold can be used from the keyboard, and streaming text is not read out piece by piece to a screen reader
- [ ] `npm run check` and `npm run test:e2e` pass
