# Beat Frets rebuild: Phase 1 audit

Audit of `canaroo/lord` at v1.65 (commit `48b509d`), done before the move to a mobile-only,
landscape, Colorful Stage–style rhythm game. Nothing in the game has been changed yet.

## What's in the repo today

| Area | Files | Size | What it is |
| --- | --- | --- | --- |
| Menus and flow | `js/main.js`, `index.html`, `css/style.css` | 4,929 + 655 + 1,559 lines | One large file runs every screen: home, song list, Song of the Day, boards, players, options, calibration, battles, lending, challenges, share links, orientation, wake lock, boot. |
| Gameplay | `js/game.js` | 910 | Judging, score, rock meter, overdrive, long notes, boss and battle attacks. |
| Drawing | `js/render.js` | 1,674 | Canvas 2D. Draws into a 400×225 pixel buffer, one scanline at a time ("Mode 7" style), then scales it up with no smoothing. |
| Input | `js/input.js` | 289 | Keyboard, gamepads (Xbox/PS/Switch), and touch via pointer events. |
| Songs | `js/songs.js` | 1,717 | **27 original chiptune songs**, written as data and synthesised in the browser (9 themes × ROOKIE/PRO/BOSS). Gives a beat grid and note events, which is ideal for building charts. |
| Charts | `js/chartgen.js`, `js/analyzer.js` | 404 + 375 | Turns onsets into 2–5 lane charts. The analyzer reads imported MP3s (FFT, onsets, beats). |
| Extra modes | `js/tiles.js`, `js/boss.js`, `js/daily.js`, `js/bonus.js` | 919 + 416 + 89 + 66 | Tiles (switched off since 1.46), boss battles, Song of the Day, bonus MP3 tracks (`songs/index.json` is empty). |
| Online | `js/world.js`, `js/share.js`, `js/firebase-config.js`, `firestore.rules` | 489 + 74 + 25 | Firebase world boards, challenges, live battles, WebRTC song lending. |
| Sound | `js/sfx.js` | 210 | Synthesised SFX, plus music and effects volume buses. |
| Saves | `js/save.js`, `js/library.js` | 534 + 108 | localStorage profiles, settings and runs; IndexedDB for imported MP3s. |
| PWA | `sw.js`, `manifest.webmanifest`, `icons/` | | Versioned offline cache. The manifest says `display: fullscreen`, `orientation: any`. |
| Tests | `tests/*.test.js`, `tests/e2e.js` | ~700 + 2,088 | Node unit tests; a Playwright run that plays the game with a simulated Xbox controller. |
| Demo | `demo/` (Riff Rescue) | 900 | A separate tap-circle experiment that reuses `songs.js`. |
| Build | none | | Plain JS with no build step. GitHub Pages serves the branch root as-is (no `.github/` workflows). |

## 1. What to keep

- **The song pack (`js/songs.js`).** 27 deterministic, original songs with exact beat grids and
  per-note pitch/role data. They need no audio files, so they always work offline, and the same
  data can feed a new 12-sublane chart builder. Keep `build()` and `render()` (the offline
  synth); add a new chart output.
- **The clock model in `game.js`.** It already does what the spec asks for at its core: song time =
  `AudioContext.currentTime − startAt − outputLatency − calibration`, and each press is judged
  at the event's own `timeStamp`, not at the frame. Keep the idea, rebuild the code.
- **The smoothed clock from Riff Rescue (`demo/riff.js`).** It uses `getOutputTimestamp()`,
  carried forward between the phone's coarse audio ticks. That fixes the jitter `currentTime`
  shows on some Android phones. Fold it into the new master clock.
- **`sw.js`'s versioning scheme.** `?v=` on every code file, cache-first for versioned files,
  network-first with a 3 s fallback for pages. Keep the pattern and swap in the new file list.
  `tests/version.test.js` keeps it honest.
- **Pieces that still apply:** the wake-lock helper, pause on `visibilitychange`, the pinch and
  double-tap blockers in `input.js` (the iOS `gesturestart` handling), the touch calibration
  screen idea, the Sfx music/effects bus split, the e2e test's static server and Playwright
  setup, icons, and the `add-song` skill (it will need a new chart section).
- **Save storage helpers** (`save.js`: storage wrapper, profile initials, settings defaults).
  The run and score schema will be new.

## 2. What to cut

- **Keyboard and gamepad everywhere:** `input.js` keys, pad layouts and glyphs, focus
  management and arrow-key navigation throughout `main.js`, and the desktop `keys` layout
  (400×225) in `render.js`.
- **Guitar Hero mechanics:** fixed 2/3/4/5 lanes, rock meter, ×1–×4 streak multiplier,
  Overdrive (swipe up / Space), star rating, crowd and stage escalation tied to the
  multiplier, and the "hold to restart R" key.
- **Upright play:** the 2-lane portrait layout, portrait strike-line settings, and every
  "turn the phone to change mode" path. Portrait becomes a "rotate" screen and nothing more.
- **Tiles mode** (`tiles.js`, already switched off).
- **The 5-fret chart generator** (`chartgen.js`): it can't express sublanes, widths, ribbons,
  flicks or traces. It gets replaced, not adapted.
- **Probably cut (your call, see the questions):** boss battles, Song of the Day, Firebase
  world boards, challenges and share links, live battles and song lending, MP3 import (an
  auto-built chart for a 12-sublane game would be far below hand-tuned quality), bonus MP3
  tracks, and the Riff Rescue demo.
- **Old save data:** old scores are on 2–5 fret charts and can't compare with new charts.

## 3. Bottlenecks and traps

### Timing
- **There's no `rAF` drift problem.** Note positions come from the audio clock every frame.
  What's missing:
  - Smoothing for coarse `currentTime` steps (Android) via `getOutputTimestamp()` (the demo
    has it, the game doesn't).
  - A fallback when `outputLatency` is missing (older iOS Safari reports 0): the calibration
    default and the tap-test have to cover it.
  - `timeAt()` clamps past events to 250 ms and maps `performance.now()` to audio time each
    frame, without a stable mapping between the two clocks. It should be one calibrated
    mapping, updated slowly.
- **iOS audio states aren't handled.** Nothing listens to `AudioContext` `statechange`, so the
  iOS `interrupted` state (a call, Siri, an alarm) isn't caught; only `suspended` is resumed,
  and only when no game is paused. The silent switch mutes Web Audio on iPhone unless the
  audio session is set to playback, so the game only shows a tip.
- **Resume rewinds 1 s and counts in.** That's good for feel, and worth keeping in the spec.

### Rendering
- **It's already a single canvas, not DOM notes.** But a 400×225 buffer, drawn in whole-pixel
  rectangles one scanline at a time, can't draw crisp curved ribbons, thin trace bars, angled
  chevrons, or the fine width differences between 2 and 3 sublanes on a phone. At 12 sublanes
  across ~300 px, a sublane is ~25 buffer px but a ribbon edge is jagged.
- **Allocations every frame:** particles and popups are pushed as new objects (`particles.push({…})`),
  banners are re-filtered with `.filter()`, and `Math.random()` shake. That's fine for 4 lanes;
  it will stutter on GC under Master-level density. It needs pools.
- **Gradients and glows are rebuilt each frame.** Nothing is pre-rendered to offscreen sprites.

### Input
- **Fixed lanes:** `stage.hitTest()` maps a touch to one of 2/4 lanes. There's no concept of
  sublane coverage, note width or overhang padding.
- **One kind of flick:** "up only", measured from a single start sample. There's no ring buffer
  per pointer, no velocity or angle, no left/right, no flick at the end of a hold.
- **No "resting finger" logic for traces:** touches only count on `pointerdown`.
- `pointercancel` drops the finger outright. For holds, a bezel brush should be forgiven for a
  few frames, not ended.

### Layout and PWA
- `manifest.webmanifest`: `orientation: any`, `display: fullscreen`. It needs
  `orientation: landscape`, and `standalone` (see the iOS note below).
- **iOS Safari ignores the manifest's orientation and has no `screen.orientation.lock()`.** Only
  a "rotate to landscape" overlay works there. Android Chrome can lock only in fullscreen or as
  an installed app.
- The viewport meta tag is already correct (`viewport-fit=cover`, no zoom). Safe-area variables
  exist in CSS, but the canvas fills the screen with no inset-aware layout for outer lanes or
  the pause button.
- `touch-action: none` is only on `#stage`. Menus use `manipulation` (fine), but there's no
  `position: fixed; overflow: hidden` lock on `html`/`body`, which stops iOS rubber-banding in
  some standalone cases.
- **There's no `100dvh` anywhere.** The layout relies on `position: fixed; inset: 0`, which
  works but should be checked against the iOS toolbar showing and hiding in Safari (not
  installed).

### Code structure
- **`main.js` is a 4,900-line monolith** that ties menus, online features and gameplay
  together. Rebuilding beside it is far easier than editing it.
- **Two-thirds of the e2e test is controller-driven** and tests features being cut. The new game
  needs a new e2e that sends synthetic multi-touch pointer events.

## Decisions (answered 2026-12-19)

| Question | Decision |
| --- | --- |
| Where | **Replace in place.** The old game is deleted and the new one is built at the root. The live site only changes when this branch is merged into the branch GitHub Pages publishes. |
| Look | **Full crisp synthwave.** Smooth vector style at full device resolution, new fonts, no pixel buffer. |
| Language | **TypeScript + Vite.** A GitHub Actions workflow builds and publishes to Pages. One manual step: repo Settings → Pages → Source → "GitHub Actions". |
| Keep | **World leaderboards** (Firebase, new boards for the new charts) and **MP3 import** (with a new 12-sublane auto-charter). |
| Cut | Riff Rescue demo, Song of the Day, boss battles, live battles, song lending, challenges and share links, Tiles, bonus MP3 tracks, keyboard and controller, upright play. |

## Architecture

- **Rendering:** Canvas 2D at full device resolution, with a render-scale setting
  (1.0 / 0.75) for older phones. Perspective is worked out in math per note, not per scanline.
  Note heads, glows, lane dividers and particles are sprites pre-rendered to offscreen
  canvases. Particles and popups come from fixed pools. No new library: Pixi would add about
  450 KB for little gain at this scale.
- **Modules (`src/`):**
  - `engine/clock.ts`: the audio master clock, `getOutputTimestamp()` smoothing, and a slowly
    updated `performance.now()` ↔ audio-time mapping, so events are judged at their own
    timestamps.
  - `engine/audio.ts`: unlocks on the first gesture; handles iOS `interrupted`/`suspended`
    states and pause on `visibilitychange`; pre-decodes SFX buffers (tap, critical, flick,
    trace, tick); separate music and SFX volume, with SFX subtle by default.
  - `engine/input.ts`: tracks 10 pointers by `pointerId`, with a 12-sample ring buffer
    `(x, y, t)` each for flick velocity and angle; forgives `pointercancel` and bezel brushes
    for about 80 ms on holds.
  - `chart/schema.ts`, `chart/load.ts`, `chart/validate.ts`: types, beats → seconds,
    chord-bar detection, and a validator run in tests.
  - `chart/generate.ts`: pack songs → 12-sublane charts (Easy / Normal / Hard / Expert /
    Master).
  - `chart/autochart.ts`: MP3 analysis → 12-sublane charts (reuses the analyzer's onsets and
    beats).
  - `game/judge.ts`: timing windows, combo, life, score, FAST/LATE, AP state.
  - `game/notes.ts`: per-type rules (tap, critical, flick, trace, hold ribbons and ticks).
  - `render/`: highway, notes, ribbons, chord bars, FX pools, fever lighting.
  - `ui/`: title → song carousel → difficulty and speed/offset drawer → play → results;
    calibration; options.
  - `online/`: world boards (rewired), offline post queue.
  - `pwa/`: service worker (built file list + version), wake lock, orientation overlay.
- **Charts:** every pack song gets 5 charts, generated from its composition data and saved as
  JSON files under `public/charts/`, so charts are fixed and testable. One hand-authored
  showcase chart for Master.
- **Life at 0:** the song keeps going in a "no score" state, with a one-tap RETRY always on
  screen.

### Chart format (first draft)

```jsonc
{
  "format": "beatfrets-chart/1",
  "song": "power-chord-party",
  "difficulty": "master",          // easy | normal | hard | expert | master
  "level": 26,
  "offset": 0,                      // seconds, added to every time
  "bpmEvents": [{ "beat": 0, "bpm": 132 }],
  "notes": [
    { "type": "tap",      "beat": 4,    "lane": 0, "width": 3 },
    { "type": "tap",      "beat": 4,    "lane": 9, "width": 3, "critical": true },
    { "type": "flick",    "beat": 5,    "lane": 4, "width": 4, "dir": "up" },   // up | left | right
    { "type": "trace",    "beat": 5.5,  "lane": 6, "width": 2 },
    { "type": "hold", "critical": false,
      "waypoints": [
        { "beat": 6,   "lane": 2, "width": 3 },
        { "beat": 7,   "lane": 5, "width": 4, "ease": "inOut", "tick": true },
        { "beat": 8,   "lane": 8, "width": 2, "ease": "linear" }
      ],
      "end": "flick", "endDir": "right"        // release | trace | flick
    }
  ]
}
```

Lanes are 0–11 (left edge of the note), `lane + width ≤ 12`. Times are in beats, so tempo
changes just work; the loader turns them into seconds once. Chord bars are worked out at load
time from notes that share a time.

## Build order

1. Scaffold: Vite + TS, remove the old game, landscape manifest, service worker, Pages workflow.
2. Engine: clock, audio and input, with unit tests (window maths, flick detection, clock
   mapping).
3. Charts: schema, validator, generator for the 27 songs × 5 difficulties.
4. Renderer: highway, all note types, ribbons, chord bars, FX, fever.
5. Judge: life, combo, score, FAST/LATE, AP.
6. UI flow: carousel, quick drawer, results, calibration, options, rotate overlay.
7. World boards (new board keys and Firestore rules) and MP3 import with the new auto-charter.
8. Verification: Playwright at phone landscape sizes (iPhone and Pixel emulation) with synthetic
   multi-touch, plus drift checks at several speeds and offsets, pause/resume after a hidden
   tab, and safe-area screenshots. Real-device checks on iOS Safari and Android Chrome are
   listed for you to do, since a headless browser can't fully stand in for them.
