# Beat Frets knowledge (as of version 2.5.0, December 2026)

Upload this file to the Claude project's **Files**. Refresh it after each release (ask Claude to
update `docs/claude-project/KNOWLEDGE.md`).

## The game today

- **Play:** https://canaroo.github.io/lord/ (landscape phone PWA; installs to the home screen and
  plays offline).
- **Repo:** `canaroo/lord`. TypeScript 5.9 + Vite 6. Unit tests with `node --test`, browser tests
  with Playwright using a multi-touch bot (`tests/e2e/run.js`).
- **Songs:** 27 original songs synthesised on the phone (`src/songs/pack.js`), plus importing any
  MP3 (analysed in the browser, `src/analysis/analyzer.js`, then charted by the generator).
- **Difficulties:** Easy, Normal, Hard, Expert, Master, Overdrive. Levels are about Easy 7–9,
  Normal 11–15, Hard 16–22, Expert 22–28, Master 27–33 and Overdrive 32–38.
- **Note types:** tap, hold (sliding ribbons with waypoints), flick (up / up-left / up-right),
  trace, critical (gold). Hold ends come in four kinds: let-go-whenever (thin end), timed (solid
  outlined cap, judged on the lift at 1.5× the tap windows), flick end and trace end. Crossing
  holds and hand-offs appear from Expert up.
- **Note Lab:** a hand-made tutorial song, first in the list, that teaches every note type.
- **Online:** World leaderboards via Firebase (its web config is public by design).
- **Key files:** `src/chart/generate.ts` (chart generator, `TIERS`, `GENERATOR_VERSION` = 4),
  `src/chart/quality.ts` (rules), `src/game/judge.ts` (judging), `src/render/renderer.ts`,
  `src/songs/tutorial.ts` (Note Lab), `tools/chart-report.ts`, `.claude/skills/add-song/` (skill
  for composing a new song).

## Release history

| Version | What it was |
| --- | --- |
| 2.0.0 | Rebuild as a landscape phone game (TypeScript + Vite, synthwave look). |
| 2.1.0 | Polish pass. |
| 2.2.0 | Feedback round 1: thicker notes, timing fixes, clearer flicks, life grows with song length. |
| 2.3.0 | Feedback round 2: notes on kick/snare/melody only, the same rhythm for repeated music, both thumbs used, no stacking, rare traces. The chart-rule system and `docs/FEEDBACK.md` start here. |
| 2.4.0 | Feedback round 3: notes follow the loudest sound, a harder Master, the new Overdrive tier, timed releases, crossings and hand-offs. |
| 2.5.0 | Feedback round 4: every hold, crossing, timed release and critical follows the music; imports listen more closely. |

## Feedback rounds and decisions

- **Round 1** (VIS, RHY, DIF): notes looked like slivers, timing felt off, flicks were unclear.
  Fixed with thicker notes (R9), notes drawn a frame ahead (R7) and healing on good hits (R8).
- **Round 2:** chose "melody + drums by tier", "one trace run per section" and "stronger flick
  colour only". Rules R1–R6.
- **Round 3:** chose "loudest sound wins", both a harder Master and a new tier, both crossing
  holds and hand-offs, and timed releases from Hard up with a looser window. Rules R10–R13.
- **Round 4:** chose crossings only on held notes, every hold a ringing sound, timed releases only
  where a sound clearly stops, and criticals only on big moments. Flicks, chords and hand-offs
  were left as they were. Rules R14–R16.

## The rules (all checked automatically)

| Rule | What it says |
| --- | --- |
| R1 | Notes on sounds you tap along to (kick, snare, toms, accents, melody); never on hi-hats alone. |
| R2 | Repeated music gets the same rhythm (≥85% of repeated bars). |
| R3 | Both thumbs work: centre third ≤45% of notes (Easy ≤60%), each side ≥30%. |
| R4 | No stacking on the same spot within a beat (≤10%). |
| R5 | Traces are rare: Expert+ only, one run per section, runs 16+ bars apart. |
| R6 | Flicks point only up, up-left or up-right; hot magenta with a white outline. |
| R7 | A note meets the line when its beat is heard (sync error <15 ms). |
| R8 | Room for mistakes grows with song length. |
| R9 | Notes thick enough to read (0.42 of a lane tall). |
| R10 | Loud hits get a note where there's room (Easy ≥80% up to Master/Overdrive ≥95%). |
| R11 | No notes on quiet moments (≤6% up to Expert; Master ≤35%, Overdrive ≤40%). |
| R12 | Timed ends from Hard up; crossings and hand-offs from Expert up. |
| R13 | Each tier is ≥1.15× busier than the one below. Notes per second, Easy to Overdrive: 1.6 · 2.2 · 3.2 · 3.9 · 5.1 · 6.0. |
| R14 | Holds last as long as their sound rings (≥95%, within an 8th); no crossing over a loud hit. |
| R15 | Timed ends where the sound stops (≥95%, within a 16th). |
| R16 | Gold only on a crash or a section's first note (≥95%). |

The next new rule is **R17**.

## Known limits

- Charts can only be as dense as the music: slow songs top out lower (Pixel Overture's Overdrive
  is level 32).
- Songs made of short hits (Ringmaster's Gallop) have few holds, because nothing in them rings.
- Imported MP3s are one mixed track, so ring lengths are a guess: holds match their sound 44–80%
  of the time there, and gold lands on a real crash about 90% of the time.

## Open ideas (not started)

- **Charts always fresh after an update.** The service worker serves `charts/*.json` cache-first
  and those file names aren't versioned. After an update, a player could briefly get old charts
  until the cache name changes. Fix: fetch charts network-first, or put the version in their names.
- **Imports: better crossings.** In the test song, 1–2 crossings on the top tiers still fall over a
  hit the composition marks as loud. The analyser's loudness scale could be tuned for this.
- **Harder top tiers need faster songs.** New BOSS-tier songs with high BPM and busy drums would
  raise the level ceiling (use the add-song skill).
- **A feedback-round Skill.** Each round repeats the same loop: questions, measure, rule, fix,
  before → after, release. That could be a Claude Skill.
