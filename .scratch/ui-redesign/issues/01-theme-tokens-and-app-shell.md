# 01: Theme tokens and app shell

**What to build:** Switching between **Builder mode** and **Run mode** visibly changes the colour scheme. The UI gets one stylesheet holding both palettes as semantic tokens (frame, frame-muted, accent, primary-fill, on-primary, text, text-secondary, border, surface), switched by a `data-mode` attribute on the root, plus the shared status colours (not started, running, waiting for approval, succeeded, failed). It sets the system font stack and a large heading scale, and gives every button, input and select its base shape: a circle for icon-only buttons, a pill for anything with text. No shadows, gradients, transitions or animations. The top bar holds only the product name and a pill-shaped mode toggle, filled with the mode's frame colour. Every inline style is removed from the components. The content stays in one stacked column for now. See the spec's "Palettes" and "Contrast rules" for which colour may be used where.

**Blocked by:** None (can start immediately)

**Status:** done

- [ ] Builder mode uses `#252B48 #445069 #5B9A8B #F7E987` and Run mode uses `#27374D #526D82 #9DB2BF #DDE6ED`, both on a shared off-white work area
- [ ] Components refer only to semantic tokens, never raw hex values
- [ ] The contrast rules hold: Builder primary is yellow fill with navy text; teal and yellow are never used as text on white; Run primary is `#27374D` with white text; `#9DB2BF` is used for borders only
- [ ] The top bar shows only the product name and the mode toggle, with `aria-pressed` buttons
- [ ] No inline styles remain; no new dependencies are added
- [ ] Focus states are clearly visible in both modes
- [ ] The existing smoke tests and `npm run check` pass
