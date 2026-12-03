# 07: Empty screens

**What to build:** When no Workflow is open in **Builder mode**, the canvas area shows a flat inline-SVG illustration in the Builder palette and a single **New Workflow** pill, which opens the switcher with its name field focused. When no **Run** is selected in **Run mode**, the centre shows an illustration in the Run palette and a single **Start a Run** pill, which opens the Start Run band. These are the only illustrations in the UI, in the waaark.com flat style with no motion.

**Blocked by:** 03: Builder action bar; 04: Run mode dock

**Status:** done

- [ ] "No Workflow open" shows an illustration and a New Workflow pill that opens the switcher's name field
- [ ] "No Run selected" shows an illustration and a Start a Run pill that opens the Start Run band
- [ ] Illustrations are decorative to assistive technology and use only the mode's palette tokens
- [ ] The existing smoke tests and `npm run check` pass
