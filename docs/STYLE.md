# Beat Frets style sheet (2.6.0)

The look in one line: **a synthwave stage, dimmed, behind a glassy highway; bright glossy notes on
top; everything else at the edges.** Sekai-style clarity, Beat Frets' own colours, type and shapes.

Tokens live in two places: CSS custom properties in `src/style.css` (`:root`) for the menus, and
`COLORS` / `FX_COLORS` / `JUDGE_COLOR` in `src/render/renderer.ts` for the canvas.

## Colour

| Token | Value | Use |
| --- | --- | --- |
| `--ink` | `#07031a` | Page background, deepest shadow |
| `--panel` | `rgba(18, 8, 46, 0.78)` | Panels, HUD plates (canvas uses `rgba(8,3,24,0.55)`) |
| `--line` | `rgba(160, 130, 255, 0.28)` | Hairlines, panel borders |
| `--cyan` | `#2bd9ff` | Taps, primary accent, left rail |
| `--pink` | `#ff4fb8` | Brand accent, PLAY, progress, right rail |
| `--gold` | `#ffd23a` | Criticals, ALL PERFECT, Fever, rank S |
| `--violet` | `#b07bff` | Holds |
| `--mint` | `#5cffc4` | Traces, healthy life |
| `--text` / `--dim` | `#f2ecff` / 62% | Body text / secondary text |

Difficulties: Easy `#5cffc4`, Normal `#2bd9ff`, Hard `#ffd23a`, Expert `#ff4f6a`, Master `#c77dff`,
Overdrive `#ff7a2e` (`--d-*`).

Judgements: PERFECT `#7ff8ff` (white-to-cyan gradient), GREAT `#ff8fe0`, GOOD `#7dffb0`, BAD
`#b08cff`, MISS `#9aa0b8`. FAST `#59c8ff`, LATE `#ff9a4a`, wrong-way FLICK `#ff6ad5`.

Ranks: S gold, A pink, B cyan, C mint, D grey.

## Type

| Face | Where |
| --- | --- |
| **Orbitron** 700–900 | Display: logo, titles, judgements, combo, difficulty names, buttons |
| **Rajdhani** 600–700 | Body: hints, settings, life number, **the score** (tabular, so digits never jitter; Orbitron's slashed zeros read as blobs at HUD size) |

All live numbers (score, combo, countdown) are drawn from pre-rendered tabular digit sprites.

## Notes: colour and shape

Every note is layered like a glossy key: soft glow, dark rim (reads on bright Fever flashes),
bevelled body (light top, deep bottom), gloss on the top half, a bright sheen line, and a mark in
each end cap.

| Note | Colour | Shape cue |
| --- | --- | --- |
| Tap | cyan | Plain caps |
| Critical | gold | A four-point star in each cap, bright inner edge |
| Hold head / ribbon | violet | A dot in each cap; ribbon is a gradient that brightens toward the line, with light running along its edges while held |
| Timed hold end | violet / gold | Solid white outline (let go on it) |
| Let-go-whenever end | violet / gold | Thin bar |
| Flick | magenta | White outline, a chevron on the note and a big arrow gliding the way to flick |
| Trace | mint | Thin bar with a diamond node |

## Hit feedback

| Judgement | What you see |
| --- | --- |
| PERFECT | Lane flash, bright flare, a crisp white line snapping out along the judgement line, a ring, 14 sparks (24 and a second gold ring on a critical) |
| GREAT | Softer flare, a ring, 7 sparks |
| GOOD / BAD | A muted lavender flare and a small ripple, 2 sparks |
| MISS | Nothing on the line; grey MISS sinks |
| Lane touched | A light beam rises from the line in the touched lanes and fades ~150 ms after release |
| Flick | The arrow flies off with two ghosts and a bright slash along its path |

## Layout during play

- **Top left:** life bar (20 segments, white damage trail, mint glow when healing) with its number;
  a pink progress hairline under it.
- **Top right:** a small recessed pause key (the touch area stays 64 px wide), the score, and a
  rank gauge from 50 to 100% with C / B / A / S ticks. A live FULL COMBO / ALL PERFECT tag sits to
  the left of the score.
- **Combo:** beside the upper highway on the right, clear of every note; it springs on each hit and
  turns gold during ALL PERFECT.
- **Judgement:** centred, low on the highway, drawn *beneath* the notes.
- **Before the first note:** a title banner (song, difficulty and level) slides in with a countdown
  bar; it leaves before the first note reaches the horizon.
- **Background dim** (0–100%, default 55%) darkens the stage behind the highway.
- **Fever:** rails and line turn gold, rim light breathes with the beat down both screen edges and
  embers rise beside the highway. Notes never change colour.

## Motion

| Token | Value | Use |
| --- | --- | --- |
| `--ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Screens, sheets, rows rising in |
| `--ease-spring` | `cubic-bezier(0.2, 1.45, 0.4, 1)` | Difficulty keys, badges, the rank frame |
| `--ease-in` | `cubic-bezier(0.5, 0, 0.75, 0)` | Things leaving |
| `--t-fast` / `--t-mid` / `--t-slow` | 0.14 s / 0.22 s / 0.45 s | Press, panel, backdrop cross-fade |
| Canvas spring | `1 + (from − 1)·e^(−22t)·cos(26t)` | Judgement pop (from 1.38) and combo bounce (from 1.14) |

Menus animate only `transform` and `opacity`. `prefers-reduced-motion` shortens everything.

## Performance rules

- Nothing on the canvas uses `shadowBlur` or `filter` per frame: glows are baked into sprites when
  the layout changes (notes, arrows, judgement words, digits, badges, banner, rim light).
- Particles, rings, flares, pops and streaks come from fixed typed-array pools.
- The only per-frame strokes are the floor grid, beat lines, hold ribbons and a few rings.

## Song select

- Generated jackets (`src/ui/jacket.ts`): five motifs picked by the title, in the theme's colours.
- The backdrop cross-fades to the selected song's jacket and colour.
- Difficulty keys are angled (skewed −12°) with a colour foot; diamond gems mark AP (gold), FC
  (cyan) and cleared (violet).
- Icons are inline SVG (`src/ui/icons.ts`), never emoji.

## Screenshots

`E2E_ONLY=shots npm run e2e` writes 2x screenshots of song select, the settings sheet, the intro
banner, a Master song mid-chorus and its results to `tests/e2e/shots/show-*.png`.
