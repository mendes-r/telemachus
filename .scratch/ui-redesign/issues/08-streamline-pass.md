# 08: Streamline pass

**What to build:** Remove the top bar and move the mode toggle to the top of the Dock as a floating pill. Shrink type and controls (13px base, ~28px buttons, 1px borders). Dock panels slide open and closed (180ms, off under reduced-motion). Align labels and fields in the Workflow switcher and dock panels on one grid. Shrink the empty-screen illustrations.

**Blocked by:** none

**Status:** done

- [x] No top bar; the toggle and its pending-approval badge live in the Dock header
- [x] Smaller type scale and controls
- [x] Dock panels animate open/closed; no animation under `prefers-reduced-motion`
- [x] Popups and dock forms aligned (checked by screenshot)
- [x] Smoke tests, typecheck and unit tests pass
