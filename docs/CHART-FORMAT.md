# Beat Frets chart format (`beatfrets-chart/1`)

One chart is one difficulty of one song, as JSON. The game ships them for the song pack in
`public/charts/<song>.json` (all six difficulties of a song in one file:
`{ "song": "<id>", "charts": { "easy": {…}, "normal": {…}, … } }`), and builds the same shape in the
phone for imported MP3s. Types: `src/chart/schema.ts`. Checks: `src/chart/validate.ts`.

## The highway

12 **sublanes**, numbered 0 (left) to 11 (right). Every note covers `width` sublanes starting at
`lane`, so `lane` + `width` ≤ 12. Wide notes are easy to hit and narrow ones are precise; touches
also count 0.75 of a sublane outside a note (1.5 for a held hold), so thumbs don't need to be exact.

## Time

Notes are placed in **beats**, so a chart reads like sheet music and survives tempo changes.

| Field | Meaning |
| --- | --- |
| `offset` | Seconds into the audio at which beat 0 falls. |
| `bpmEvents` | `[{ "beat": 0, "bpm": 120 }, …]`. The first must be at beat 0; beats increase. |

Seconds for a beat come from the tempo map (`TempoMap` in `src/chart/compile.ts`).

## A chart

```json
{
  "format": "beatfrets-chart/1",
  "song": "pixel-overture",
  "title": "Pixel Overture",
  "difficulty": "master",
  "level": 30,
  "offset": 0.42,
  "bpmEvents": [{ "beat": 0, "bpm": 132 }],
  "notes": [ … ],
  "fever": [{ "start": 64, "end": 96 }],
  "cues": [{ "beat": 0, "text": "TAP NOTES AS THEY HIT THE LINE" }],
  "endBeat": 210
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `difficulty` | yes | `easy`, `normal`, `hard`, `expert`, `master` or `overdrive`. |
| `level` | yes | 1–40, shown on the difficulty buttons. The pack runs about 5–9 (Easy) to 27–33 (Master) and 32–37 (Overdrive). |
| `fever` | no | Beat spans where the visuals escalate (brighter road, gold rails). Never changes note colours. |
| `cues` | no | Short text shown above the highway at a beat (tutorials). |
| `endBeat` | no | When the song is over, if it's earlier than the audio's end. |

## Notes

Every note has `beat`, `lane`, `width` and may have `"critical": true` (gold, worth 1.5×, a wider
PERFECT window of ±50 ms, a chime).

### Tap

```json
{ "type": "tap", "beat": 4, "lane": 3, "width": 3 }
```

Touch it as it reaches the line.

### Flick

```json
{ "type": "flick", "beat": 8, "lane": 0, "width": 4, "dir": "up" }
```

Touch and swipe. `up` takes any direction; `left` and `right` are diagonals, drawn 40° off
straight up: they want a swipe within 55° of the arrow that leans its way (the wrong way
caps the note at GREAT and shows FLICK under the judgement). A finger already down can slide onto a flick and
swipe. A swipe is a fast move (about 0.5 px/ms) over a short distance (4% of the screen height).

### Trace

```json
{ "type": "trace", "beat": 9.5, "lane": 5, "width": 2 }
```

No tap needed: any finger on it as it crosses the line is PERFECT. Traces come in sweeps.

### Hold (with slides)

```json
{
  "type": "hold",
  "start": "tap",
  "waypoints": [
    { "beat": 16, "lane": 2, "width": 3 },
    { "beat": 18, "lane": 6, "width": 3, "ease": "inOut", "tick": true },
    { "beat": 20, "lane": 8, "width": 2 }
  ],
  "end": "flick",
  "endDir": "right"
}
```

A ribbon from the first waypoint to the last. Between two waypoints the ribbon moves from the
first's lane and width to the next's along `ease` (set on the earlier one): `linear` (default),
`in`, `out` or `inOut`. A waypoint with `"tick": true` adds a tick there.

| Field | Values | Meaning |
| --- | --- | --- |
| `start` | `tap` (default), `trace` | Tap the head, or just have a finger there. |
| `end` | `release` (default), `timed`, `trace`, `flick` | How it finishes. `release` (thin end): stay on to (nearly) the end, then let go whenever; lifting early only loses the rest. `timed` (solid outlined cap): let go right on the end; the lift is judged like a tap on 1.5× the windows (PERFECT ±62.5 ms … BAD ±187.5 ms), lifting before that window is a MISS and still holding after it is BAD. `trace`: a finger on the ribbon at the end. `flick`: a swipe at the end, in `endDir`. A ribbon counts as covered by any finger on it, so two holds can cross (each thumb keeps the ribbon on its side) and a hold can be handed from one thumb to the other. |
| `critical` | `true` | A gold hold: head, ticks and end all count as critical. |

Ticks (every half beat, plus tick waypoints) score while any finger covers the ribbon. A finger
can leave and come back; a dropped hold costs a little life per missed tick and doesn't break the
combo until a tick is actually missed.

### Chords

Notes on the same beat are a chord: the game draws a bar between them (it can be switched off). A
chord is just several notes at one beat; they mustn't overlap.

## Rules the validator enforces

- `format` is `beatfrets-chart/1`; `difficulty` is one of the six; `level` is 1–40.
- `lane` 0–11, `width` 1–12, `lane` + `width` ≤ 12, on every note and waypoint.
- Holds have at least 2 waypoints with increasing beats; eases, `start`, `end` and `endDir` are
  known values.
- Two heads (taps, flicks, traces, hold starts) on the same beat don't overlap.
- Tempo starts at beat 0 and increases.

## Scoring (for reference)

| | Window | Score | Combo | Life |
| --- | --- | --- | --- | --- |
| PERFECT | ±41.7 ms (critical ±50 ms) | 100% | keeps | +2 (not hold ticks) |
| GREAT | ±83.3 ms | 70% | keeps | +1 (not hold ticks) |
| GOOD | ±108.3 ms | 50% | breaks | |
| BAD | ±125 ms | 0 | breaks | −40 |
| MISS | later | 0 | breaks | −80 (a hold tick −40) |

A note is worth 1,000 × its weight (1, critical 1.5, a hold tick 0.1, a critical tick 0.15),
plus a combo bonus of +1% per 100 combo, up to +10%. Life starts at 1,000 and never goes past it; at 0 the score freezes,
the song plays on, and a RETRY chip appears. Grades: S ≥ 95% of the maximum, A ≥ 88%, B ≥ 78%, C ≥ 65%.

## Making charts

- **Pack songs**: `npm run build-charts` generates all six difficulties from the song data in
  `src/songs/pack.js` (`src/chart/generate.ts`), and `npm test` checks the committed files are
  current. `npm run song-stats` prints levels and the technique mix; `npm run chart-report`
  checks every chart against the player-feedback rules in [FEEDBACK.md](FEEDBACK.md) (notes on the
  kick, snare and melody; same music, same rhythm; both sides used; no stacking; rare traces).
- **Imported MP3s**: the phone analyses the audio (`src/analysis/analyzer.js`) and runs the same
  generator.
- **By hand**: write the JSON (see `src/songs/tutorial.ts`, the Note Lab, for every note type) and
  check it with `validateChart`.
