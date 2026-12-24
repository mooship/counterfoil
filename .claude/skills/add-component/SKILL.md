---

name: add-component
description: Add or change a shared interface component in src/client/components. Use when a screen needs a control or display element that does not exist yet, or when changing how one looks or behaves.
---

# Add a component

`DESIGN.md` holds the rules: tokens, permitted colour pairings, motion and words. Read it first. Use an existing component if one fits.

1. **Behaviour:** find it in Base UI. Do not hand-build a dialog, menu, combobox or sheet.
2. **Test first:** in `src/client/components/`, find the component by role and label, and use it by keyboard as well as by pointer.
3. **Build:** put styles beside it in a `.css.ts` file, using tokens only. If no token fits, add one named for its role to the contract and to every theme. Text arrives as props, already translated.
4. **Show every state** in `src/client/design/gallery.tsx`, including empty, invalid and pending. `gallery.test.tsx` then checks accessibility and a 320-pixel screen in every theme.
5. **Test what usually breaks:**
   - a long unbroken word, and 200% text at 320 pixels wide
   - controls at least 44 pixels in both directions, inside a sheet too
   - forced colours, where backgrounds vanish: selection needs a system colour, and shape needs a border
   - reduced motion
6. **Look at it** on `/design`, on a phone and a desktop, in light and dark.
7. Update `DESIGN.md` if it gains a component or a rule. Refresh `docs/screenshots/` if what they show has changed.

Tests that measure drawn pixels must not depend on the installed fonts: use one short word, or load the font.

`ui-reviewer` reviews the result.
