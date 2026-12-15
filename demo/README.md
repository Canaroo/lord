# Riff Rescue (demo)

An experiment beside Beat Frets: a tap-circle rhythm game with a comic-book story, for a phone held
sideways. Play it at `/demo/` (canaroo.github.io/lord/demo/ once published). It's separate from Beat
Frets and borrows only its song engine (`../js/songs.js`): the one song, **Power Chord Party**, is
synthesized in the browser and every marker sits on its exact beats.

## The mission

**Mission 01: Pizza Panic.** Dot's delivery scooter dies in a storm 90 seconds before kickoff, with
ten pizzas for the team. The rock rescue squad (AMP, ECHO and FUZZ) plays her through it.

The song has seven sections. After each of the five middle ones, a checkpoint panel shows how that
part of the trip went: **GREAT!** if you scored at least 70% of that section's points, **UH-OH...** if
not (a tow truck stops for her, or a bus soaks her). Four or more great checkpoints earn the best
ending; fewer, a colder one. If HOPE runs out, the mission fails.

## Playing

| Marker | What to do |
| --- | --- |
| Circle | Tap it as its ring closes in, in number order. 300 within 60 ms, 100 within 110 ms, 50 within 160 ms. |
| Slider | Tap the start, then keep a thumb on the ball until the end. Scored on the tap and how much of it you followed. |
| Spinner | Spin a thumb round the centre until time runs out (about 1.3 turns a second fills it; extra turns score bonus points). |

Taps are judged at the moment the finger landed (the touch's own timestamp), against a smooth song
clock (the audio output timestamp, carried forward between the phone's coarse audio ticks), and
count up to 1.6× a circle's radius away. If Beat Frets has a touch-screen audio offset saved on this
phone (Options), the demo uses it too. Every touch flashes where it landed, and a dot follows each
finger while it's down. The playfield is drawn at 640×360 and the browser stretches it to the screen,
so it holds 60 frames a second on mid-range phones.

**HOPE** drains slowly while markers are coming and fills with every hit; a miss costs a chunk of it.
Combos raise the score by 10% for every 10 in a row. Turning the phone upright, or switching away,
pauses the song.

The chart (147 markers: 125 circles, 21 sliders, 1 spinner) is built from the song's beats by
`buildChart()` in `riff.js`: verses, choruses (with eighth-note pairs) and a solo each have their
own pattern, with a breath around every checkpoint.

## Files

- `index.html`: the briefing, results and turn-your-phone screens.
- `riff.js`: chart, judging, story panels and drawing (a 640×360 playfield scaled up for the pixel look).
- `riff.css`: the screens' style.

`window.RiffRescue` exposes the run and its clock for testing.
