# Beat Frets: working notes for Claude

## Testing before a push

The full browser run (`npm run e2e`) plays Note Lab several times in real time with a multi-touch
bot and takes about 6 minutes, so don't run it for every change.

**Every change:** run `npm test` (type check + unit tests, seconds), plus the browser section that
covers what changed, then push:

| Changed | Run | About |
| --- | --- | --- |
| Judging, scoring, input, notes, the renderer's playfield | `E2E_ONLY=play npm run e2e` | 1 min |
| The song clock, audio, pause/resume, note speed or offset | `E2E_ONLY=sync npm run e2e` | 2 min |
| Layout, safe areas, rotation, screens, CSS | `E2E_ONLY=layout npm run e2e` | under 1 min |
| Results, retry, life-out, options, the pause button, pack loading | `E2E_ONLY=flow npm run e2e` | 1.5 min |
| The service worker or what's cached | `E2E_ONLY=offline npm run e2e` | seconds |
| A song or the chart generator | `npm run chart-report` (must say every chart passes), `npm run build-charts`, commit `public/charts/`, then `npm test` and `E2E_ONLY=import npm run e2e` | 1 min |
| Importing songs or the audio analyser | `E2E_ONLY=import npm run e2e` | under 1 min |
| Only docs or style tweaks with no new behaviour | `npm test` alone | seconds |

**Full run (`npm run e2e`) only for big changes:** gameplay, scoring or timing, charts, input,
saving, the service worker or versioning, or anything touching several areas at once. When in
doubt about whether a change is big, say which sections you ran.

A run that fails must be fixed before pushing, whichever kind it was. Screenshots of every screen
land in `tests/e2e/shots/` (not committed): look at them after visual changes.
`E2E_ONLY=shots npm run e2e` (about 2.5 min, never part of the full run) adds 2x screenshots of
song select, the settings sheet and a Master song mid-chorus; `docs/STYLE.md` is the style sheet.

## Player feedback

Feedback goes through `docs/FEEDBACK.md`: log it as given, give it a category (RHY, PLC, TYP, VIS,
DIF, AUD, UX), turn it into a rule with a number, check it (chart rules in `src/chart/quality.ts`,
run by `tests/unit/quality.test.ts`, the e2e **import** section and `npm run chart-report`), fix
until the check passes, then record the before/after numbers in the log. Measure before deciding:
run `npm run chart-report` first to see how the charts stand against the feedback.

## Versions

The version lives only in `package.json`; the game and the service worker take it from there, and
every build gets a fresh cache name. Bump the minor version for new songs or features, and add a
line under "Versions" in the README.

## Publishing

Don't wait for approval before pushing finished work: once the checks above pass, commit and push,
then explain what changed (with previews or screenshots where useful). The user reviews afterwards
and asks for changes if needed. Still ask before starting when a request is unclear.
