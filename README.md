# Beat Frets

A rhythm game for phones, played sideways with your thumbs. Notes slide down a glowing synthwave
highway onto the line: tap them, hold and follow sliding ribbons, flick, and sweep through traces.
27 original songs are synthesised right on the phone, each with six difficulties, and you can
import any MP3 for the game to chart for you. Installs to the home screen and plays offline.

**Play it:** https://canaroo.github.io/lord/ (open it on a phone, turn it sideways, then *Add to
Home Screen* for full screen).

New in 2.0: the whole game was rebuilt as a landscape phone game. See [Versions](#versions).

## How to play

The highway has 12 narrow lanes; notes cover a few of them, and a thumb near a note counts.

| Note | Looks like | Do this |
| --- | --- | --- |
| **Tap** | a cyan bar | Touch it as it reaches the line. |
| **Critical** | a gold bar | The same, worth 1.5× with a little more leeway. |
| **Hold** | a purple bar with a ribbon behind it | Touch and keep your thumb on the ribbon, following it when it slides. Ticks along it score while you're on. Letting go early only loses the rest. |
| **Flick** | a hot magenta bar with a white outline and an arrow gliding off it: straight up, diagonally up-left or diagonally up-right | Touch and swipe the way the arrow points: up takes any direction; a diagonal wants a swipe leaning that way (straight up won't do). Some holds end in a flick. |
| **Trace** | a thin green bar with a diamond | Just have a thumb there as it passes. No tap needed. |

Notes on the same beat are joined by a bar: hit them together with both thumbs.

| Judgement | Timing | Score | Combo |
| --- | --- | --- | --- |
| PERFECT | within 42 ms (criticals 50 ms) | 100% | keeps |
| GREAT | 83 ms | 70% | keeps |
| GOOD | 108 ms | 50% | breaks |
| BAD | 125 ms | 0 | breaks, costs life |
| MISS | | 0 | breaks, costs life |

Every 100 combo adds 1% to every note's score, up to +10%. Life starts at 1,000 (a MISS costs 80,
a BAD 40) and every PERFECT note heals 2, GREAT 1, so longer songs give more room: about 20 misses
spread through a 2-minute song, about 55 through a 10-minute one. If it runs out the score stops counting but the song plays on, and a **RETRY** chip lets
you start again at once. FAST/LATE under each judgement tells you which way you're off; after a song
the results show the totals and suggest an offset if you lean one way.

## Difficulties

Every song has **Easy, Normal, Hard, Expert, Master** and **Overdrive**, with a level number on
each (about 7–9 for Easy up to 27–33 for Master and 32–38 for Overdrive). Notes follow the loudest
sound: the hits that stand out (kick, snare, accents) get notes first, and quieter melody notes only
come in from Master up. Hi-hats and background parts never get a note on their own, and music that
repeats is charted the same way each time. Your thumbs share the work across both sides of the
highway. Easy is wide notes on the strong beats. A hold is always a sound that rings: it starts
with the note and lasts as long as you hear it. Hard brings chords, sliding holds, flicks and
**timed releases**, only where the held sound stops cleanly: a hold with a solid outlined end means
let go right on it (early or late costs), a thin end means let go whenever. Expert and up add
**crossing holds** (two ribbons swap sides; each thumb keeps the one on its side), only on a long
held note with no loud hit underneath, **hand-offs** (a ribbon crosses over and the other thumb
takes it), rare trace sweeps and directional flicks. Gold criticals mark only the big moments: a
crash or the first note of a section.
Overdrive takes every hit the drums and melody play, doubles up the loud ones for both thumbs, and
packs holds under busy taps. Choruses light
up in **fever**: the road glows gold, but the notes never change colour.

New here? **Note Lab** (first in the list) shows every note type in 45 seconds.

## Setup and options

On the song screen, the **SPEED** button slides up a quick settings sheet (note speed, timing
offset, background dim, volumes, mirror, chord lines, FAST/LATE, calibration). The gear button opens
all the options:

- **Note speed** 1.0–12.0 in 0.1 steps. Higher is faster and less cluttered.
- **Timing offset** −200 to +200 ms in 1 ms steps. **CALIBRATE TIMING** plays clicks: tap along and
  it suggests the offset for your phone and headphones (Bluetooth needs a lot more than wired).
- **Volumes** for music and hit sounds. Each judgement and note type has its own sound (PERFECT bright, GREAT softer, GOOD a thud; flicks swish, criticals ring).
- **Background dim** 0–100% (default 55%): darkens the stage behind the highway so notes stand out.
- **Mirror**: flips every chart left to right (diagonal flicks swap sides too).
- **Menu sounds**: soft clicks on swipes and picks (on by default).
- **Vibration** on hits and menu picks (Android phones; iPhone browsers can't vibrate; off by default).
- **Chord lines, FAST/LATE text, ALL PERFECT glow, fever effects** on or off.
- **Quality**: SHARP, BALANCED or LIGHT, for older phones or to save battery.

Pausing (the pause key at the top right, locking the phone, switching apps or turning it upright) stops the song;
**RESUME** counts you back in from a moment earlier, in sync. Speed and offset can be changed on
the pause screen too.

## Songs

| Song | Theme | Tier | BPM | Levels (Easy · Normal · Hard · Expert · Master · Overdrive) |
| --- | --- | --- | --- | --- |
| Pixel Overture | Chiptune | Rookie | 104 | 8 · 13 · 17 · 22 · 27 · 32 |
| Turbo Cartridge | Chiptune | Pro | 140 | 9 · 12 · 18 · 24 · 29 · 34 |
| Castle Overdrive | Chiptune | Elite | 168 | 8 · 14 · 22 · 25 · 31 · 36 |
| Haunted Hallway | Spooky | Rookie | 112 | 8 · 12 · 17 · 22 · 27 · 32 |
| Graveyard Shift | Spooky | Pro | 138 | 9 · 14 · 17 · 24 · 29 · 35 |
| Witching Hour | Spooky | Elite | 172 | 8 · 15 · 22 · 25 · 31 · 37 |
| Garage Jam | Rock | Rookie | 104 | 8 · 13 · 16 · 22 · 27 · 32 |
| Power Chord Party | Rock | Pro | 128 | 9 · 13 · 20 · 25 · 29 · 35 |
| Amp Overload | Rock | Elite | 160 | 8 · 14 · 22 · 28 · 31 · 36 |
| Hero's Dawn | Epic | Rookie | 120 | 8 · 13 · 17 · 22 · 28 · 32 |
| Final Quest | Epic | Pro | 152 | 7 · 13 · 21 · 28 · 29 · 35 |
| Dragon's Lair | Epic | Elite | 172 | 8 · 14 · 22 · 25 · 32 · 36 |
| Starlight Drift | Space | Rookie | 108 | 8 · 13 · 17 · 22 · 27 · 32 |
| Warp Speed | Space | Pro | 140 | 9 · 13 · 18 · 23 · 28 · 33 |
| Galactic Showdown | Space | Elite | 168 | 8 · 14 · 22 · 25 · 31 · 37 |
| Big Top Parade | Carnival | Rookie | 112 | 8 · 12 · 17 · 22 · 27 · 32 |
| Clown Car Chaos | Carnival | Pro | 138 | 9 · 13 · 17 · 24 · 29 · 34 |
| Ringmaster's Gallop | Carnival | Elite | 172 | 8 · 14 · 22 · 25 · 32 · 37 |
| Café Cha-Cha | Salsa | Rookie | 112 | 8 · 12 · 18 · 23 · 27 · 32 |
| Conga Line | Salsa | Pro | 140 | 9 · 13 · 20 · 24 · 30 · 35 |
| Fuego Mambo | Salsa | Elite | 172 | 8 · 14 · 22 · 25 · 33 · 37 |
| Block Party | Hip hop | Rookie | 88 | 8 · 11 · 17 · 22 · 27 · 32 |
| Cipher Session | Hip hop | Pro | 130 | 9 · 13 · 20 · 24 · 29 · 35 |
| Mic Drop | Hip hop | Elite | 165 | 8 · 12 · 20 · 25 · 30 · 35 |
| Ode to Joy (Remix) | Classical | Rookie | 112 | 8 · 12 · 18 · 22 · 27 · 32 |
| Für Elise Rocks | Classical | Pro | 138 | 9 · 13 · 21 · 24 · 29 · 35 |
| Hall of the Mountain King | Classical | Elite | 126 | 9 · 14 · 21 · 27 · 33 · 38 |

The first time you play a song, the phone synthesises it (a few seconds); after that it's saved.

## Your own music

**MY MUSIC → IMPORT** takes an MP3 (or any audio file the phone can play). The game finds the beat
and the notes, builds all six difficulties, and keeps the song on the phone. Songs imported in
Beat Frets 1.x carry over and get their new charts the first time you open them.

## World leaderboards

Set a three-letter **NAME** tag and every new best is posted to that song and difficulty's world
board (🏆 on the song screen or the results). Without a connection the score waits on the phone and
posts when you're back online. Runs where life ran out aren't saved. Imported songs have boards
too: players with the same file share one.

Saved scores from 1.x don't carry over: the notes and scoring are new, so 2.0 starts fresh boards.

## Development

TypeScript + Vite, no runtime dependencies.

```
src/chart/      chart format (schema), validator, compiler (tempo map, holds, chords), generator
src/engine/     audio (master clock, SFX, unlock), song clock, multi-touch input + flick detection
src/game/       judge (windows, holds, flicks, traces, score, life), session (play loop, pause)
src/render/     perspective geometry and the Canvas renderer (sprites, pooled effects, HUD)
src/songs/      the song pack (pack.js), sections, chart building, Note Lab, catalog
src/analysis/   audio analysis for imported songs
src/state/      settings and records (localStorage), imported songs (IndexedDB)
src/online/     world leaderboards (Firebase; config in firebase-config.ts, rules in firestore.rules)
src/ui/         screens: title, song select, options, pause, results, calibration
src/pwa/        service worker template (vite.config.ts fills in the file list and version)
tools/          build-charts.ts: pack charts → public/charts/; chart-report.ts: chart rules report
docs/           FEEDBACK.md (player feedback → rules), CHART-FORMAT.md, VERIFICATION.md, REBUILD-AUDIT.md
```

```bash
npm install
npm run dev            # http://localhost:5173 (open on a phone on the same Wi-Fi with --host)
npm test               # type check + unit tests (seconds)
npm run e2e            # browser tests with real multi-touch (about 6 min); E2E_ONLY=play|sync|layout|flow|offline|import
npm run build          # production build in dist/
npm run build-charts   # regenerate public/charts/ after changing a song or the generator
npm run song-stats     # levels and technique mix for every chart
npm run chart-report   # every chart against the player-feedback rules (docs/FEEDBACK.md)
```

Player feedback is logged, sorted and turned into checked rules in [docs/FEEDBACK.md](docs/FEEDBACK.md).
The chart format is documented in [docs/CHART-FORMAT.md](docs/CHART-FORMAT.md); what's tested and
what to check on a real phone is in [docs/VERIFICATION.md](docs/VERIFICATION.md).

Pushes to the default branch deploy to GitHub Pages through `.github/workflows/pages.yml` (Settings
→ Pages → Source must be **GitHub Actions**).

## Versions

- **2.6.3**: settings sliders only move on a deliberate sideways drag (from where they are, not
  jumping to the finger), so scrolling the settings with a thumb never changes one by accident.
  A tap on a slider does nothing; the − / + buttons still step speed and offset.
- **2.6.2**: the judgement line sits higher (at least 24% of the screen above the bottom edge,
  was 17%) and the highway keeps 48 px clear of each side, so flicks, diagonal ones especially,
  start away from where Android's home, switch-apps and back swipes begin.
- **2.6.1**: on Android the game goes full screen (navigation bar hidden) every time a song
  starts, restarts or resumes, in Chrome and in the installed app, so a flick near the screen edge
  only shows the system bar instead of leaving the game. If full screen drops mid-song, the song
  pauses.
- **2.6.0**: a look-and-feel pass (no changes to judging, scoring or charts; the style sheet is
  [docs/STYLE.md](docs/STYLE.md)). Glossy bevelled notes that differ by shape as well as colour,
  a dimmable stage behind a glassy highway with beat lines running down it, lane beams while a
  thumb is down, PERFECT / GREAT / GOOD hits that look different, living hold ribbons and flick
  slashes. The combo moved beside the highway and the judgement sits beneath the notes, so nothing
  covers what's coming. New HUD: segmented life bar, progress line, tabular score with a C/B/A/S
  gauge and a smaller pause key. Fever adds rim light and embers at the sides. A title banner and
  countdown bar before the first note. Song select gets a generated jacket for every song, a
  backdrop that follows the selected song, angled difficulty keys with AP/FC gems and a slide-up
  quick settings sheet; results get a rank slam, judgement bars and a NEXT button. Menu sounds,
  Background Dim and Mirror options.
- **2.5.0**: player feedback, round 4 (see [docs/FEEDBACK.md](docs/FEEDBACK.md)): every note has a
  reason in the music. Holds last exactly as long as their sound rings, timed releases only where
  the sound stops cleanly, crossings only on long held notes with no loud hit under them, and gold
  criticals only on crashes and section starts. Imported songs are listened to more closely (a ring
  ends at the next hit; crashes are told from hi-hats by how long the cymbal rings) and are charted
  again the next time you play them.
- **2.4.0**: player feedback, round 3 (see [docs/FEEDBACK.md](docs/FEEDBACK.md)): notes follow
  the loudest sound (loud hits first; no notes on quiet moments up to Expert), a harder Master and a
  new **Overdrive** difficulty above it, timed-release holds (solid outlined end) next to
  let-go-whenever holds (thin end), crossing holds and hand-offs, and Note Lab lessons for all three.
  Imported songs are charted again with the new rules the next time you play them.
- **2.3.0**: player feedback, round 2 (see [docs/FEEDBACK.md](docs/FEEDBACK.md)): notes follow the
  kick, snare and melody only, repeated music gets the same rhythm, both thumbs share the work
  across the sides instead of the middle, no more stacking on one spot, traces rare (Expert and
  Master, at most one run per section, 16+ bars apart), flicks hot magenta with a white outline,
  and automatic chart checks on every song and on imported music.
- **2.2.0**: player feedback: thicker notes (sized to the lanes, closer to the reference game),
  flick arrows that point clearly straight up, diagonally up-left or diagonally up-right, notes
  drawn one display frame ahead so they meet the line exactly when the beat is heard, and life
  that heals on good hits so the room for mistakes grows with the song's length.
- **2.1.0**: polish: bigger flick arrows that stream the way to flick, clearer and louder hit sounds,
  hit bursts graded by judgement, glowing held notes, a beat pulse on the line, a live AP/FC badge,
  a rolling score, smoother judgement and combo animations, screen transitions, a song carousel
  that follows your finger, results that count up and stamp the grade, and vibration on hits.
- **2.0.0**: rebuilt from scratch as a landscape phone game: 12-lane perspective highway, taps,
  criticals, sliding holds with ticks, flicks (any way, diagonal left, diagonal right), traces, chords; five
  difficulties per song with levels; audio-clock timing with calibration; life with instant retry;
  fever; Note Lab tutorial; offline PWA. Kept: the 27-song pack, MP3 import and world leaderboards.
  Removed: keyboard and controller play, Tiles, Song of the Day, boss battles, live battles,
  challenges and bonus tracks.
- **1.x**: the original Guitar Hero–style Beat Frets (keyboard, controller and touch, five frets).
  Its history is in the git log.
