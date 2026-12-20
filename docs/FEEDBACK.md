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
| **R5** | TYP | Traces are rare highlights. | None on Easy–Hard; Expert and up at most one trace run per section (16 bars for imports), runs at least 16 bars apart, at most one trace-style hold start/end in any 16 bars | `quality.test.ts`; e2e **import** |
| **R6** | TYP / VIS | Flicks point only straight up, up-left or up-right, and look unlike every other note. | No other direction in any chart; arrows drawn at 0° or ±40°; flick bars hot magenta with a white outline | `quality.test.ts`, `judge.test.ts`; screenshots |
| **R7** | RHY | A note meets the line when its beat is heard. | Charts within 10 ms of the audio's onsets; notes drawn one display frame ahead; e2e **sync** mean error <15 ms | e2e **sync**; one-off onset check (2.2.0) |
| **R8** | DIF | Room for mistakes grows with the song's length. | PERFECT heals 2, GREAT 1; ~20 spread misses survivable in 300 notes, ~55 in 1,800 | `judge.test.ts` |
| **R9** | VIS | Notes are thick enough to read at a glance, not slivers. | 0.42 of a lane tall, at most 7.5% of the screen | `engine.test.ts` (layout); screenshots |
| **R10** | RHY | Loudest sound wins: a loud hit (the loudest sound within half a bar either side) gets a note whenever there's room for one: no thumb on a hold, and no note on an equally loud hit closer than the tier's spacing. | Pack charts: Easy ≥80%, Normal ≥85%, Hard ≥90%, Expert ≥93%, Master/Overdrive ≥95% (currently 97–100%). Imports: ≥60% | `quality.test.ts`; e2e **import** |
| **R11** | RHY | No notes on quiet moments: a note sits on a sound at least 0.7× as loud as the loudest one around it. Quieter melody notes come in only from Master up. | Easy ≤2%, Normal ≤5%, Hard/Expert ≤6% (currently 0%); Master ≤35%, Overdrive ≤40% (currently 16%). Imports: Easy/Normal ≤10% | `quality.test.ts`; e2e **import** |
| **R12** | TYP | Two kinds of hold end, and crossings, at the right tiers. A *timed* end (solid outlined cap) is judged on the lift, 1.5× the tap windows; a *let-go-whenever* end (thin) only needs you on it to the end. Crossing holds swap sides; a hand-off crosses to the far side for the other thumb. | Timed ends from Hard up; crossings and hand-offs from Expert up only. (Until 2.4.0 a chart with 6+ holds also had to have both kinds of end; since 2.5.0 R15 decides which ends are timed.) | `quality.test.ts`, `judge.test.ts`; e2e **play** (Note Lab) |
| **R13** | DIF | Each difficulty is clearly harder than the one below. | Pack average notes per second ≥1.15× the tier below (currently 1.6 · 2.2 · 3.2 · 3.9 · 5.1 · 6.0) | `npm run chart-report` |
| **R14** | RHY / TYP | Every hold is a sound that rings: it starts with the note and lasts as long as you hear it. A crossing goes only on a long held note (1½ beats or more, or two notes held at once) with no loud hit under it; songs without one get none. | Pack charts: ≥95% of holds within an 8th of their sound's length (currently 100%); 0 crossings over a loud hit (0.6+). Imports, against the composition: ≥40% (currently 44–80%) | `quality.test.ts`; e2e **import** |
| **R15** | TYP | A timed release is where the held sound clearly stops: the sound ends on the grid and nothing new starts in the 16th before. Every other hold gets the let-go-whenever end. | ≥95% of timed ends within a 16th of the sound stopping (currently 100%) | `quality.test.ts`; e2e **import** (logged) |
| **R16** | TYP | Gold (critical) notes mark the big moments only: a crash, or the first note of a section. | ≥95% of criticals (currently 100%). Imports: ≥75% on a crash (currently 87–93%) | `quality.test.ts`; e2e **import** |
## Log

### 2026-12-20, batch 4 → version 2.5.0

Decisions taken with the user before building: crossings **only on held notes** (as long as the
sound, no loud hit inside, none in songs without such moments); **every hold is a ringing sound**
(no holds added for variety); timed releases **only where a sound clearly stops**; criticals **only
on big moments** (crashes and section starts). Flicks, chords and hand-offs were left as they are.

Measured first (2.4.0 charts against the music): crossings whose length matched a ringing sound
Expert 9%, Master 23%, Overdrive 15%; ordinary holds about 50%; timed ends where a sound ends
52–68%; each crossing dropped about 2 loud hits.

| # | Feedback (as given) | Category | Rule | What changed | Before → after |
| --- | --- | --- | --- | --- | --- |
| 1 | "For the cross notes, you need to make them match the rhythm of the song. I feel like that's something you're struggling with. You're just throwing notes in." | RHY / TYP | R14 | A crossing now starts on a note that rings for 1½ beats or more (or two held at once) and lasts exactly as long as it rings. It goes only where no loud hit falls inside. Quieter notes under it are left out, the same way each time the music repeats. Crossings no longer come from a timer. | Crossings over a loud hit per song: Expert 1.6 → 0, Master 3.9 → 0, Overdrive 5.6 → 0. Crossings per song: Expert 1.6 → 0.9, Master 4.0 → 0.9, Overdrive 5.9 → 1.4. These are fewer because only real held notes qualify. |
| 2 | "Whenever you're placing a note, make it meaningful because I still find that you're placing things just to place them. A lot of things don't actually follow the rhythm of the song in any way whatsoever." | RHY / TYP | R14, R15, R16 | **Holds:** only on a note that rings, ending when it stops (to a 16th). The "slide bar" holds added at bar starts for variety are gone. A ringing note becomes a hold rather than a chord. On Normal, sparse notes (a beat apart) can come under a hold for the other thumb. **Timed ends:** only where the held sound stops cleanly; the rest let go whenever. **Gold:** every section's first note and every crash (a bar apart), none by chance and none on the last note. **Placement:** the melody now maps onto each thumb's own half, since fewer holds no longer pulled the thumbs to the sides. **Imports:** a ring now ends at its band's next hit, and crashes are told from hi-hats by how long the cymbal rings (all 31 crashes in four test songs found, 5 false out of 2,500 hits). | Holds as long as their sound: Easy 35% → 100%, Normal 33% → 100%, Hard 61% → 100%, Expert 38% → 100%, Master 42% → 100%, Overdrive 34% → 100%. Timed ends where the sound stops: Hard 61% → 100%, Expert 33% → 100%, Master 43% → 100%, Overdrive 28% → 100%. Holds per song: Easy 4.3 → 3.3, Normal 4.4 → 11.0, Hard 16.0 → 14.2, Expert 18.6 → 14.7, Master 24.9 → 19.7, Overdrive 28.3 → 28.7. Gold per song: about 5 → 7–9. Imported song, holds as long as the sound: Normal 14% → 75%, Hard 56% → 80%, Overdrive 33% → 58%; gold on a crash 0% → 87–93%. Loud hits, quiet notes and notes/s barely moved. |

**Known limits:** songs made of short hits (Ringmaster's Gallop) now have only a few holds,
because nothing in them rings. An imported song is one mixed track, so how long a note rings is
still a guess there (R14 for imports is checked against the composition, at ≥40%).

### 2026-12-20, batch 3 → version 2.4.0

Decisions taken with the user before building: notes follow the **loudest sound**; both a harder
Master **and** a new tier above it; **both** crossing holds and hand-offs; timed releases on
**Hard and up** with a **looser** window than taps.

| # | Feedback (as given) | Category | Rule | What changed | Before → after |
| --- | --- | --- | --- | --- | --- |
| 1 | "Sometimes I feel myself trying to hit a note where that would match with the rhythm that's most prominent in the song and there's just not a note there. Sometimes I'll find that there are notes where there's no heavy rhythm at all and it just throws me off… if I turn off the rhythm, it just feels easier." | RHY | R10, R11 | Notes are now picked loudest first: every sound is weighed against the loudest one within half a bar, the tier keeps those above its bar (0.7 up to Expert, so only the hits that stand out; lower on Master and Overdrive), and they're taken in order of loudness, each only if it keeps the tier's spacing. A loud snare is never dropped for a quieter note beside it, as the old per-beat thresholds could. Imports lean more on the beat, since their loudness can't tell a kick from a bright guitar. | Loud hits with a note (where there was room): Easy 74% → 97%, Normal 89% → 99%, Hard 88% → 99%. Notes on quiet moments: Hard 15% → 0%, Expert 15% → 0% (Master stays 16%: the melody between drum hits, on purpose). All kick/snare hits with a note: Easy 36% → 44%, Hard 76% → 84%. Notes on melody with no drum: Hard 16% → 4%, Expert 14% → 3%. Imported song, quiet notes: Easy 2% → 1%, Normal 8% → 3%, Hard 39% → 25%; loud hits Easy 67% → 68%, Normal 80% → 70%, Hard 100% → 78% (Hard used to note almost everything). |
| 2 | "A more difficult mode would be good because the hardest mode is pretty lackluster for a hardest mode. It's quite easy in my opinion." | DIF | R13 | Master: tighter spacing (92 → 85 ms), more notes per second allowed, chords on any loud beat, timed releases, crossings and hand-offs; levels 27–33. New **Overdrive** above it: every hit the drums and melody play down to 70 ms apart, the loud ones doubled for both thumbs, more holds under busy taps, narrow notes, big jumps, 70% timed releases, crossings every 4+ bars; levels 32–38. | Master: average level 27.9 → 29.1 (top 31 → 33), peak notes/s 5.8 → 6.5, plus ~14 timed releases, 4 crossings and 5 hand-offs a song. Overdrive: 5.8 notes/s on average, 8.1 at its busiest (Master 4.9 / 6.5), levels 32–37, ~21 timed releases, 6 crossings and 7 hand-offs a song. |
| 3 | "For the notes, long notes, there should be note crossings so the notes cross into each other. You have to keep fingers on the thing and then switch the fingers." | TYP | R12 | Crossing holds (Expert and up): two ribbons start on opposite sides and swap; each thumb keeps the ribbon on its side. Hand-offs: a ribbon crosses to the far side with a tick in the middle, where the other thumb takes it and the first plays on. Judging already counted any finger on a ribbon; a crossing stays inside one bar so repeated music still charts the same. Note Lab teaches both. | Crossings per song: Expert 1.6, Master 4.0, Overdrive 5.9; hand-offs 3.9 / 4.9 / 6.6. None below Expert. |
| 4 | "There should be penalties for not releasing at the correct time but you can make those two just separate notes… hold it for the correct amount of time and then release it. There can be other notes where you have to hit it at the right time but also you can just let your finger go off it." | TYP / VIS | R12 | New hold end `timed`: a solid violet cap with a white outline. The lift (the moment no finger covers the ribbon) is judged on 1.5× the tap windows: early or late is GREAT/GOOD/BAD with FAST/LATE, lifting before the window is a MISS, still holding after it is BAD. The thin end stays "let go whenever". Hard and up mix both, evenly spread. Note Lab teaches the difference. | Timed / let-go ends per song: Hard 6 / 10, Expert 9 / 10, Master 14 / 11, Overdrive 21 / 8. Note Lab played by the bot: both timed releases PERFECT. |

**Known limit (DIF):** charts can only be as dense as the music. A slow song (Pixel Overture, 104
BPM) has about 2.3 drum and melody hits a second, so its Overdrive is mostly doubles and holds at
level 32, while fast songs reach 37. Harder songs (more BPM, busier drums) are the way to go higher.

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
In 2.4.0 they give a note to about 70–80% of the loud hits up to Expert (pack charts: 97–100%).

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
