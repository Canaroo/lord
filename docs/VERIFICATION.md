# Verification checklist

What's checked automatically, how, and what still needs a real phone. Run the automatic parts
with `npm test` (seconds) and `npm run e2e` (about 6 minutes; `E2E_ONLY=<section>` for one).

## Automatic

| Check | Where | How |
| --- | --- | --- |
| Timing windows, criticals, combo bonus cap, grades, max score | `tests/unit/judge.test.ts` | Pure judge tests. |
| Chords with two thumbs | `judge.test.ts`; e2e **play** | Unit: two fingers on one beat. Browser: the bot presses both thumbs with real multi-touch (`Input.dispatchTouchEvent`); every chord in Note Lab must be PERFECT/GREAT. |
| Hold + flick, slides, ticks, no punishing release | `judge.test.ts`; e2e **play** | A finger follows a sliding ribbon and swipes at its end; an early release only loses the rest; a cancelled finger hands its hold over. |
| Flick direction, swipe-on-tap, slide-into-flick | `judge.test.ts`, `engine.test.ts` | The flick detector fires once per stroke and re-arms; diagonal left/right take a swipe within 55° of the arrow that leans their way (straight up is the wrong way). |
| Traces | `judge.test.ts`; e2e **play** | Any touch is PERFECT, awarded on the beat. |
| Life-out: no dead end | `judge.test.ts`; e2e **flow** | The score freezes, the song plays on, the RETRY chip restarts with full life. |
| Charts follow the player-feedback rules R1–R6 and R10–R13 ([FEEDBACK.md](FEEDBACK.md)) | `quality.test.ts`; `npm run chart-report` | Every pack chart: notes on kick/snare/melody, never hats alone; loud hits get notes and quiet moments don't (up to Expert); repeated music gets the same rhythm; sides used, not the middle; no stacking; traces rare; flicks only up or diagonal; timed releases from Hard, crossings and hand-offs from Expert; each tier busier than the one below. Bad charts are shown to be caught. |
| Imported songs | e2e **import** | A pack song rendered to WAV goes through the real file import; its beats must match the song's (100%), notes land on its sounds and its loud hits (≥60%), Easy/Normal stay off quiet moments (≤10%), and all six charts pass the rules. |
| Timed releases, crossings, hand-offs | `judge.test.ts`; e2e **play** (Note Lab) | A timed end is judged on the lift (1.5× windows): early/late grade, MISS before the window, BAD when held past it; let-go-whenever ends ignore when you lift. Two crossing ribbons and a hand-off between thumbs play all PERFECT, in unit tests and with the bot's real touches. |
| Life scales with song length | `judge.test.ts` | PERFECT heals 2, GREAT 1, up to full; misses spread evenly: a 300-note chart survives about 20, an 1,800-note chart about 55. |
| Charts match the music | one-off browser check (2.2.0) | Four pack songs rendered and their onsets measured: every note's sound starts 5–8 ms after its chart time (instrument attack), so the charts sit on the beat. |
| **Drift at different speeds and offsets** | e2e **sync** | Note Lab at speed 3.0 / offset 0 and speed 11.5 / offset +80 ms, played by the bot. The mean hit error must stay within 15 ms from the first third of the song to the last, and the song clock within 25 ms of the audio clock (measured ~0 ms). |
| **Pause/resume sync after a tab switch or screen lock** | e2e **sync** | Midway through, the page is hidden (`visibilitychange`), as when the phone locks: the song pauses, then resumes with a 1.5 s rewind; the bot plays on and nothing is missed. |
| **Portrait overlay pauses play** | e2e **layout** | Turning to portrait shows ROTATE TO LANDSCAPE and pauses; turning back and RESUME carries on. |
| **Safe areas** | e2e **layout** | With insets of 47 px left/right and 21 px bottom (an iPhone in landscape), the highway, pause button and select-screen buttons stay clear of the notch and home bar. |
| Highway geometry, note speed 1.0–12.0 | `engine.test.ts` | The line and far end land where drawn; touches map back to the right sublane; travel time falls with speed. |
| Audio clock smoothing | `engine.test.ts` | Jittery 10 ms clock steps give a smooth, never-backwards song time; `getOutputTimestamp` is used when present. |
| Every chart valid; levels climb; Master uses every technique; files current | `tests/unit/chart.test.ts` | All 27 songs × 6 difficulties, Note Lab, and a fresh build compared with `public/charts/`. |
| Results, quick retry, options that stick, pause button by touch | e2e **play**, **flow** | |
| Offline play | e2e **offline** | After one visit the service worker serves the game, charts and fonts with the network off. |

Screenshots of every screen land in `tests/e2e/shots/`.

## On a real phone (before a release)

Headless Chrome can't feel latency or lock a screen, so check these by hand on an iPhone and an
Android phone, installed to the home screen:

- [ ] **Calibration**: Options (or the SPEED drawer) → CALIBRATE TIMING. Tap with the clicks; the suggested offset should be
      within ±20 ms of what feels right, and USE applies it.
- [ ] **Drift**: play a whole Master song at speed 4 and again at speed 11. Notes should hit the line
      exactly on the beat at the end of the song as at the start.
- [ ] **Screen lock**: lock the phone mid-song, unlock. The pause screen shows; RESUME counts down
      and the notes are back in sync with the music.
- [ ] **Silent switch (iPhone)**: music plays with the ring/silent switch on silent.
- [ ] **Interruption**: a call or Siri mid-song pauses play; RESUME works afterwards.
- [ ] **Multi-touch**: chords with two thumbs, a hold with one thumb while tapping with the other,
      and a hold into a flick all register. No zoom, text selection, callout or pull-to-refresh.
- [ ] **Notch and home bar**: nothing important under the notch on either side; the judgement line
      sits above the home indicator.
- [ ] **Turning**: rotating to portrait mid-song pauses and shows the overlay.
- [ ] **Wake Lock**: the screen doesn't dim during a long song.
- [ ] **Import**: MY MUSIC → IMPORT an MP3; it builds six charts and plays.
- [ ] **Offline**: airplane mode, open from the home screen, play a pack song.
- [ ] **Frame rate**: a busy Master chorus stays smooth; on an older phone try Quality: BALANCED.
