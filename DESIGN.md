# Design

The living style guide. SPEC.md section 8 says why; this says how. Run `pnpm dev` and open `/design` to see every component in every state and theme.

## Idea

A book of ticket stubs. The stub is the only loud thing on a screen: coloured stock, a perforated edge, and the title set large, condensed and heavy. Everything around it stays quiet.

Avoid poster grids, film-reel and clapperboard clichés, gradients, glass effects, paper texture and decorative icons.

| Light                                                                                              | Dark                                                                                |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ![Six ticket stubs on a phone in the light theme](docs/screenshots/iphone-16-plus-stubs-light.png) | ![The same stubs in the dark theme](docs/screenshots/iphone-16-plus-stubs-dark.png) |

`docs/screenshots/` has the sheet and the desktop too. The titles are invented.

## Tokens

Components use `tokens` from `src/client/design/tokens.css.ts`, never a raw colour, size or duration. `scripts/raw-values.test.ts` rejects those outside theme files.

| Group    | Use                                                                                                              |
| -------- | ---------------------------------------------------------------------------------------------------------------- |
| `color`  | `accent` for actions, focus and selection. `line` for control borders. `category1` to `category6` only for stock |
| `text`   | `md` is the base, and the smallest size allowed in a form field                                                  |
| `space`  | Gaps and padding                                                                                                 |
| `size`   | `target` is the smallest a control may be                                                                        |
| `radius` | `control` is the only rounding. Stubs are square                                                                 |
| `shadow` | `raised` is for sheets only                                                                                      |
| `motion` | `fast` for controls, `slow` for the tear                                                                         |

Name a token for its role. The test: could a completely different theme fill in this name without it becoming a lie?

Only these pairings are allowed, and `contrast.test.ts` measures each one in every theme:

- `ink`, `muted`, `accent` or `danger` on `bg` or `surface`
- `onAccent` on `accent`, `onDanger` on `danger`, `onCategory` on any category
- `line` on `bg` or `surface`, for borders and never for text

## Themes

Light and dark follow the system, unless `data-theme` on the root element chooses one. A theme is one file in `src/client/design/themes/` that satisfies `Theme`. `plain` is never shipped: it shares nothing with the real themes, and proves that components rely only on the contract.

## Components

| Component     | Use                                                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Stub`        | A title. Its status is always in words, because the colour means nothing                                             |
| `Button`      | `primary` once per screen, `quiet` for the rest, `danger` for deletion. Name the action: "Log viewing", not "Submit" |
| `TextField`   | An error says what is wrong and how to fix it                                                                        |
| `RatingInput` | One to ten, as a radio group                                                                                         |
| `Sheet`       | A short task over the current screen. Bottom of a phone, middle of a wide screen                                     |

- Behaviour comes from Base UI. Do not hand-build dialogs, menus, comboboxes or sheets.
- Text comes in as props, already translated.
- `stubColourFor` in the domain picks a title's stock. It never changes between visits.

## Motion

The tear is the one flourish. It plays once, when `torn` becomes true, and never on arrival. With reduced motion it is instant. Give nothing else a flourish.

## Adding a component

1. Write its test first, finding it by role and label.
2. Put it in `src/client/components/`, with its styles beside it.
3. Show every state in `src/client/design/gallery.tsx`. `gallery.test.tsx` then checks accessibility and a 320px screen in every theme.
4. Look at it on a phone and a desktop, in light and dark.
