# Player feedback log

Every piece of player feedback goes through the same five steps, so it ends up as something the
game checks automatically rather than something we hope stays fixed.

1. **Log it**: quote it as the player said it (below, under *Log*), with the date.
2. **Categorise it**: one category from the table below. Feedback that mixes several gets split.
3. **Turn it into a rule**: a measurable statement with a number ("at most one trace run per
   section"), not a feeling ("fewer traces"). One rule may cover several requests.
4. **Check it**: chart rules live in `src/chart/quality.ts` (`measure`, `problems`, `RULES`) and
   run on every chart in `tests/unit/quality.test.ts`, on imported songs in the e2e **import**
   section, and on demand with `npm run chart-report`. Rules about feel or looks get a test or a
   screenshot check instead (see *Where checked*).
5. **Fix and close it**: change the game until the check passes, then record the version and
   the before/after numbers in the log.

## Categories

| Code | Category | Covers | Usually changes |
| --- | --- | --- | --- |
| **RHY** | Rhythm and timing | Notes on the music's beats; following the song by ear; sync between sound, picture and judging | `chart/generate.ts`, `analysis/analyzer.js`, `engine/clock.ts`, `game/session.ts` |
| **PLC** | Note placement | Where notes sit across the 12 lanes: sides vs middle, stacking, hand movement, chords | `chart/generate.ts` |
| **TYP** | Note types | How often each type appears and what it asks for: flicks, traces, holds, criticals | `chart/generate.ts`, `game/judge.ts` |
| **VIS** | Visual clarity | Telling notes apart, sizes, arrows, colours, effects that hide notes | `render/renderer.ts`, `render/geometry.ts` |
| **DIF** | Difficulty and life | Levels, density, life gauge, failing, song length | `game/judge.ts`, `chart/generate.ts` (TIERS, levelFor) |
| **AUD** | Sound and feel | Hit sounds, volume, haptics | `engine/audio.ts`, `game/session.ts` |
| **UX** | Menus and flow | Screens, buttons, results, settings | `ui/` |

## Rules

| Rule | Category | Statement | Limit | Where checked |
| --- | --- | --- | --- | --- |
| **R1** | RHY | Notes land on sounds a player taps along to (kick, snare, toms, accents, the melody). Hi-hats, bass, guitar and arpeggios never make a note on their own. | Pack charts: ≥95% on core sounds (Easy/Normal), ≥90% (Hard+), 0 on hats alone (currently 100% and 0). Imports: ≥75% and <3% on hats alone. | `quality.test.ts`; e2e **import** |
| **R2** | RHY | The same music gets the same rhythm: a bar that sounds exactly like an earlier one gets the same note timings. | ≥85% of repeated bars, every chart (currently 99–100%) | `quality.test.ts` |
| **R3** | PLC | Both thumbs work: notes spread across the highway and don't live in the middle. | Centre third (sublanes 4–8) ≤45% of notes (Easy ≤60%); each side ≥30%; no 2-bar stretch of 6+ notes all in the centre | `quality.test.ts`; e2e **import** |
| **R4** | PLC | Notes don't pile on the same spot: the next note within a beat moves, unless the music repeats the very same sound (and then at most twice in a row). Chords are fine. | ≤10% of notes | `quality.test.ts`; e2e **import** |
| **R5** | TYP | Traces are rare highlights. | None on Easy–Hard; Expert/Master at most one trace run per section (16 bars for imports), runs at least 16 bars apart, at most one trace-style hold start/end in any 16 bars | `quality.test.ts`; e2e **import** |
| **R6** | TYP / VIS | Flicks point only straight up, up-left or up-right, and look unlike every other note. | No other direction in any chart; arrows drawn at 0° or ±40°; flick bars hot magenta with a white outline | `quality.test.ts`, `judge.test.ts`; screenshots |
| **R7** | RHY | A note meets the line when its beat is heard. | Charts within 10 ms of the audio's onsets; notes drawn one display frame ahead; e2e **sync** mean error <15 ms | e2e **sync**; one-off onset check (2.2.0) |
| **R8** | DIF | Room for mistakes grows with the song's length. | PERFECT heals 2, GREAT 1; ~20 spread misses survivable in 300 notes, ~55 in 1,800 | `judge.test.ts` |
| **R9** | VIS | Notes are thick enough to read at a glance, not slivers. | 0.42 of a lane tall, at most 7.5% of the screen | `engine.test.ts` (layout); screenshots |

## Log

### 2026-12-20, batch 2 → version 2.3.0

| # | Feedback (as given) | Category | Rule | What changed | Before → after |
| --- | --- | --- | --- | --- | --- |
| 1 | "Make sure the notes are actually going along with the rhythms of the songs, including the imported songs… if you decide to actually try to follow the rhythm like a normal rhythm game… you would miss most of the notes." | RHY | R1, R2 | Notes come only from core sounds on every tier (pack songs say which sounds those are; imports drop hat-only onsets). A bar that repeats earlier music gets the same picks, holds and drops as the first time, and each note's choices come from the music around it rather than a running random stream. The import path is now tested end to end with a real file. | Bars repeating earlier music with the same rhythm: Hard 75% → 100%, Expert 82% → 100%, Master 87% → 100%. Notes on hats alone: Master 7% → 0%. Notes on core sounds: Expert 88% → 100%, Master 85% → 100%. Imported song: beats 100% on the real ones, Easy/Normal notes 99–100% on core sounds. |
| 2 | "Make sure the flick notes are also only going up and diagonal left and right. Make it more obvious when it's a flick note." | TYP / VIS | R6 | Directions were already up and ±40° since 2.2.0 (now also checked on every chart). Flick bars are now hot magenta with a bright white outline, unlike taps (cyan), holds (violet) and criticals (gold). | Visual check in screenshots. |
| 3 | "Stop spamming trace notes. Those are supposed to be sparse." | TYP | R5 | Traces only on Expert and Master: at most one run per section, runs at least 16 bars apart, and at most one trace-style hold start/end in any 16 bars. | Trace notes per 100 bars: Hard 8 → 0, Expert 30 → 17, Master 57 → 23. Trace runs: Expert one every 18 bars → one every 30; Master one every 10 bars → one every 24. |
| 4 | "Make sure the notes aren't pancaking, stacking on top of each other… only when it matches the beat." | PLC | R4 | The next note within a beat moves 2–3 lanes, unless the very same sound repeats, and then at most twice in a row. | Notes on the previous note's spot (same sound repeating excluded): Normal 16% → 0%, Hard 30% → 1%, Expert 39% → 3%, Master 32% → 3%. |
| 5 | "Put them on different sides. Make sure I'm not just hitting the middle the entire time." | PLC | R3 | Each thumb owns its half and reaches only 1.5 lanes past the centre line; melody pitch spreads notes across the half (low left, high right) by its rank in the song; flat melodies alternate hands; chords spread wide. | Notes in the centre third: Easy 57% → 12%, Normal 82% → 14%, Hard 77% → 33%, Expert 68% → 28%, Master 51% → 24%. Left/right split: Hard 35/65 → 49/51, Expert 28/53 → 48/47. |

**Known limit (RHY):** an imported song is one mixed recording, so bass and guitar can't be told
apart from drums and melody the way pack songs can. Imports reach ~100% on core sounds on
Easy/Normal and ~80% on Hard and up (the rest are on bass or guitar hits, never on hats alone).

### 2026-12-20, batch 1 → version 2.2.0

| # | Feedback | Category | Rule | What changed |
| --- | --- | --- | --- | --- |
| 1 | Notes "feel a little too much like a sliver" | VIS | R9 | Notes sized to the lanes (0.42 of a lane, capped at 7.5% of the screen). |
| 2 | "Judging the beat and when the note comes in… feels a little off" | RHY | R7 | Charts measured 5–8 ms from the audio onsets (fine); notes now drawn one display frame ahead. |
| 3 | Flicks "need to be very clear: diagonal left, straight, or diagonal right" | VIS / TYP | R6 | Arrows at 0° and ±40°; diagonals judged within a 55° cone. |
| 4 | "A 2-minute song versus a 10-minute song should feel different" for health | DIF | R8 | Good hits heal, so the room for mistakes grows with the song. |

## Intake template

Copy this for each new piece of feedback:

```
### <date>, batch <n>
- Feedback (as given):
- Who / device / song / difficulty (if known):
- Category: RHY | PLC | TYP | VIS | DIF | AUD | UX
- Existing rule it falls under (or "new rule"):
- Proposed rule, with a number:
- How it will be checked:
```

## Adding a rule

1. Add the measurement to `measure()` and the limit to `RULES` / `problems()` in
   `src/chart/quality.ts`, with the next rule number.
2. Add a case to `tests/unit/quality.test.ts` showing the rule catches a bad chart.
3. Run `npm run chart-report`: it lists every chart that breaks a rule.
4. Fix the generator until the report says *every chart passes every rule*, then
   `npm run build-charts` and commit `public/charts/`.
5. Add the rule to the table above and the feedback to the log.
