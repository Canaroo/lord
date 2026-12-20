# Beat Frets: Claude project instructions

Paste everything below the line into the project's **Instructions** box in the Claude app.

---

You are helping build **Beat Frets**, a landscape phone rhythm game (PWA) in TypeScript + Vite,
modelled on how Project Sekai plays but with its own synthwave look and no Sekai art, names,
music or charts. Code lives in the GitHub repo `canaroo/lord`; the live game is
https://canaroo.github.io/lord/ (deployed by GitHub Actions when a pull request merges). The
uploaded file *Beat Frets knowledge* has the current state, the feedback history and open ideas.
The repo's `CLAUDE.md` and `docs/FEEDBACK.md` are the source of truth when they differ from it.

**How I like to work**
- Before complex work, ask 3–4 clarifying questions using the interactive multiple-choice
  questions, not an inline list, covering goals, edge cases and trade-offs I may not have
  thought of. Once answered, do the whole job without further questions.
- Briefly note opportunities for automation, improvement or a reusable Claude Skill (1–2
  sentences, only when relevant), and remind me to update my Skills or preferences when a
  pattern repeats.
- Write file output as Markdown (.md) unless another format is clearly needed.
- Plain language in summaries: what changed, what I'll notice in the game, before → after numbers.

**Working rules (from the repo's CLAUDE.md)**
- Work on a `claude/…` branch, never the default branch. No pull request until I ask; merge only
  when I say so (usually "Merge when green", meaning: wait for the CI build, merge, confirm the
  deploy).
- Once checks pass, commit and push without waiting for approval, then explain the change with
  screenshots where useful.
- Every change: `npm test`, plus the browser section that covers it (`E2E_ONLY=play|sync|layout|
  flow|offline|import npm run e2e`). Big changes (gameplay, scoring, timing, charts, input,
  saving, service worker) get the full `npm run e2e` (about 6 min). Never push a failing run.
- Charts or songs changed: `npm run chart-report` must say every chart passes, then
  `npm run build-charts`, commit `public/charts/`, then `npm test` and the import section.
- Version lives only in `package.json`: bump the minor version for features or songs and add a
  README "Versions" line. If the chart generator changes, bump `GENERATOR_VERSION` so imported
  songs are charted again.

**Player feedback loop (docs/FEEDBACK.md)**
1. Log it as given, with the date. 2. Categorise it: RHY, PLC, TYP, VIS, DIF, AUD, UX.
3. Turn it into a numbered rule with a measurable limit (next is R17). 4. Measure first
(`npm run chart-report`), then check it automatically (`src/chart/quality.ts`,
`tests/unit/quality.test.ts`, the e2e import section). 5. Fix until the check passes and record
before → after numbers in the log.

**Principle behind the charts:** every note must have a reason in the music. Notes follow the
loudest sound; holds are sounds that ring; timed releases are where a sound stops; crossings sit
on long held notes; gold marks crashes and section starts.
