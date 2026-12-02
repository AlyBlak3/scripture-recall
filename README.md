# Scripture Recall

Audio-first Bible memorization, real-life application, and a living prayer list.
Runs as a plain static web page — no build step, no server, no accounts, no fees.

**Live app:** https://alyblak3.github.io/scripture-recall/

## The idea

The master plan (`Scripture_Recall_Audio_Bible_System.md`) describes a library of 100+
narrated audio lessons. The expensive, unsolved part of that plan was *producing* the
audio: paid voice credits per lesson, or a local text-to-speech setup to install and
maintain.

This app skips that problem. **The phone reads the lesson aloud itself** using the voice
already built into iOS or Android, and the app inserts the *real* silences where the
script calls for them. So a lesson is just a Markdown file. Write it, commit it, and it
plays.

That means:

- No per-lesson cost, ever.
- A new lesson is a text file, not a recording session.
- Fixing a typo is editing a line, not re-recording 18 minutes.
- Prayer requests stay on the device and are never sent to a voice service — which is
  what the plan's privacy rule asks for.

## Writing a lesson

Create a Markdown file in `scripts/` and add it to `lessons.json`. The format is the one
in the master plan, and the app understands four markers:

| You write | The app does |
|---|---|
| `## REAL-LIFE APPLICATION` | Starts a new section (the name is shown, not spoken) |
| `[PAUSE: 10s]` | Ten seconds of actual silence for the listener to answer |
| `> Wherefore, my beloved brethren...` | Reads it as Scripture — slower, shown in italics |
| `[PRAYER LIST]` | Reads the current active prayer requests from this device |

Anything in `<!-- comments -->` or other `[BRACKETS]` is a production note and is never
spoken. Everything else is read aloud as written.

The top of the file holds the details:

```markdown
# Scripture Recall — 001: James 1:19

- Translation: KJV
- Verse: James 1:19
- Scripture verified: 2026-10-19 (bible-api.com, KJV, public domain)
- Review verses: none
```

Then add the lesson to `lessons.json`, and set `"status": "ready"` so it becomes
playable. The `verses` array is what the app schedules for review, so the wording there
must be the exact verified text.

`scripts/SR_001_James_1_19_script.md` is a complete worked example of all eight segments.

## What the app does on its own

- **Spaced repetition.** Finishing a lesson brings its verse back later in the same
  session, then the next day, then 3, 7, 14, 30 and 60 days out — the master plan's
  schedule, handled automatically instead of in a CSV. Answering "needs work" moves it
  back a step so it returns sooner. The intervals live in `reviewScheduleDays` in
  `lessons.json`, so changing the schedule does not mean touching code.
- **Quick review.** When verses come due, the app builds a review session on the spot —
  reference, real silence, then the answer. No script file needed.
- **Living prayer register.** Add a request and it is read in every lesson's closing
  prayer from then on. Nothing is ever closed, resolved, or reworded automatically; only
  you change a status. States: active, updated, answered, paused, closed.
- **Driving safety.** One big button. Nothing to read, type, or navigate. Silences are
  "answer out loud or in your head," never "close your eyes."

## Making it sound human

This is the part that decides whether anyone actually listens, so it is worth the
twenty minutes.

### 1. Download a real voice (free, biggest single improvement)

Out of the box, Apple devices only have the *compact* voices — Fred, Albert, and the
novelty ones. They sound like a 1990s answering machine. The good voices are a free
download that most people never find:

- **iPhone / iPad:** Settings › Accessibility › Spoken Content › Voices › English →
  pick one marked **Enhanced** or **Premium**. Evan, Nathan and Tom are good male
  narrators and match the master plan's voice direction.
- **Mac:** System Settings › Accessibility › Spoken Content › System Voice →
  **Manage Voices** → same thing.

The app refuses to auto-select a novelty voice, ranks Enhanced/Premium voices first,
and tells you in Settings whether a good one is installed yet.

### 2. Render lessons to MP3

`tools/build_audio.py` turns a lesson script into a finished MP3 using the Mac's own
speech engine. It is free, runs offline, and the `[PAUSE: Ns]` markers become real
silence in the file:

```sh
python3 tools/build_audio.py --list-voices           # see what you have, and what is junk
python3 tools/build_audio.py scripts/SR_001_James_1_19_script.md
python3 tools/build_audio.py scripts/SR_001_James_1_19_script.md --voice "Tom (Enhanced)"
```

Then publish. The `"audio"` field is a bare file name, not a path: the app resolves it
against `audioBase` in `lessons.json`, and falls back to a local `audio/` folder when a
file is not published yet, so a lesson you just rendered plays immediately on this Mac.

```sh
tools/publish_audio.sh
```

That copies every MP3 into the audio repository and force-pushes it as a single commit —
see the comments in the script for why the history is replaced rather than appended.

All twenty-four lessons are written, verified, and rendered.

Scripture is rendered slower than teaching, with a longer breath after it, which is most
of what makes the difference between "reading" and "narrating."

Two environment variables exist for when the voice changes, because a different voice
changes more than the file size:

```sh
SR_RATE_SCALE=0.65 python3 tools/build_audio.py scripts/SR_001_James_1_19_script.md
SR_BITRATE=48k     python3 tools/build_audio.py scripts/SR_001_James_1_19_script.md
```

`SR_RATE_SCALE` exists because voices interpret the nominal words-per-minute very
differently — Evan reads the same script about 27% faster than Reed at the same setting,
which changes a lesson's character and not just its length. Enhanced voices also largely
ignore the rate parameter: scaling to 0.65 only recovered about half the difference.

Output is 64 kbps mono at 22.05 kHz and loudness-normalised to `I=-16, TP=-1.5`, the
spoken-word standard. The normalisation is not cosmetic. Evan peaks about 4 dB hotter
than Reed and left a quarter of a decibel of headroom, with 213 samples sitting at full
scale — not flat-clipping, but close enough that MP3 decoding can push inter-sample peaks
past zero and distort on a phone speaker. It also keeps every lesson at the same
loudness, so nobody is adjusting the volume between them.

### Keeping a lesson inside its target length

The master plan asks for 15-20 minutes. Rendering takes minutes per lesson, which is far
too slow a loop for editing a script down to length, so estimate instead:

```sh
python3 tools/estimate_duration.py
```

It parses a script exactly as `build_audio.py` does and predicts the runtime from the
words, the slower Scripture rate, the real silences, and the breath after each segment.
The calibration is measured rather than guessed: across the first rendered set, `say` ran
3.8%-6.7% slower than its nominal words-per-minute, because the rate flag does not
account for punctuation pauses. The high end of that range is used, so the estimate errs
long. It flags any lesson over 20 minutes and exits nonzero, so it can gate a commit.

Each lesson runs about 1,800 words of teaching plus four minutes of real silence. When a
lesson comes in long, the honest places to cut are the Bible-context exposition and the
application prose — not the pauses, the quoted Scripture, or the recall questions, which
are the parts doing the actual work.

### 3. Why this instead of Higgsfield

Higgsfield and similar services do have more natural voices, but they charge per
generation. The master plan already records what happened on the first attempt: segment
limits, credit limits, and no complete episode delivered. That does not survive 100+
lessons, and it means sending prayer requests to someone else's server.

If you want to go further than the Apple voices later, **Kokoro** (named in the master
plan) runs locally and sounds genuinely good. It needs Python 3.10+ and PyTorch — this
Mac has Python 3.9 and no torch, so it is a real install, not a five-minute job. The
lesson scripts would not change; only `build_audio.py` would.

## Why a recording still matters

**Phone browsers stop speaking when the screen locks or you switch apps.** That is an
iOS/Android restriction on web speech, not a bug we can fix. So for listening with the
phone in a pocket or on a commute, use a rendered MP3 — it plays locked, in the
background, like any podcast.

When a lesson has an `audio` file the app plays that by default, with a "Read it live
instead" button to go back to the interactive per-segment version. Live mode is better at
a desk, because it shows each line and injects your current prayer list; the recording is
better in a car.

The prayer list is deliberately **not** baked into the MP3 — it changes, and it should
never be written into a file that might get shared.

>  **Where the audio lives.** MP3s are about 8 MB each and deliberately *not* committed
> here — `audio/*.mp3` is in `.gitignore`, and `check_scripts.py` fails if one is ever
> tracked. `audioBase` in `lessons.json` points at where they are served; change it and
> every lesson follows.
>
> They are **not** served from a GitHub release. Release assets are sent with
> `Content-Disposition: attachment`, `Content-Type: application/octet-stream` and
> `X-Content-Type-Options: nosniff`, and no CORS header. Desktop browsers are lenient
> enough to play that anyway; mobile Safari is not, and treats it as a download — so the
> app worked on a laptop and silently fell back to live speech on a phone, which is the
> one place the recording actually matters. Releases cannot serve in-browser audio, and
> the missing CORS header rules out a fetch-and-blob workaround too.
>
> The git history was rewritten once to remove the lesson 001 MP3 that predated this
> arrangement, so no audio has ever been committed on the current history.

## The curriculum so far

Two units of eight, in the order the master plan sets out:

- **001-008 — James.** Listening, wisdom, doing the word, trials, the tongue, humility,
  prayer, then a review lesson that drills all seven passages against real scenarios.
- **009-016 — Psalms.** Psalm 1, Psalm 23 across two lessons, Psalm 51, Psalm 46,
  Psalm 103, Psalm 19:14, then a review. James tells you what a faithful life does; the
  Psalms give you words to say to God while you are trying to live it, so the Psalms unit
  keeps the James verses in review rather than retiring them.
- **017-024 — the Sermon on the Mount.** The Beatitudes across two lessons, salt and
  light, the Lord's Prayer, treasure, anxiety, judging, then a review that closes on the
  house built on rock. The Lord's Prayer is the centerpiece: §7 of the master plan lists
  it first among the prayer foundations to rotate through, and the lesson teaches it as a
  pattern to pray inside rather than only words to recite — it was given immediately
  after a warning against vain repetition.

Each unit keeps the earlier units in review, so by lesson 024 a verse from James is still
coming back on schedule.

The **foundation prayer** grows with the curriculum: version 1 is five lines, complete by
lesson 004, and version 2 adds four more from the Psalms by lesson 014. It stops there —
the Lord's Prayer in lesson 020 is not another version of it but the frame it sits inside,
and it is memorized as Scripture, so the app schedules and drills it like any other verse. Version 1 is kept
in `lessons.json` under `foundationPrayerHistory` and shown in the Prayer tab, because the
master plan requires that wording a listener already learned is never silently reworded.

## Tests

Four checks, all worth running before a commit, cheapest-first so a structural mistake
fails in seconds rather than after the Scripture fetch:

```sh
python3 tools/check_scripts.py        # structure, numbering, index agreement
node tools/test_app.js                # the logic lessons.json drives
python3 tools/estimate_duration.py    # nothing over 20 minutes
python3 tools/verify_scripture.py     # every quoted line against the KJV
```

Each of these exists because it caught something real: dead config the app never read,
recall questions renumbered into gaps the narrator reads aloud, a CSS variable that does
not exist, a scheduler that skipped its own first interval, and lessons that had drifted
to 24 minutes.

They are not wired to CI yet. Adding a GitHub Actions workflow needs the `workflow` OAuth
scope, which the CLI does not have here; the file can be added through GitHub's web
editor instead, which does not.

The KJV text is cached on disk at `tools/.kjv-cache.json` and restored by CI between
runs. The text is fixed and public domain, so the cache never goes stale — it exists so a
run does not depend on bible-api.com being reachable. Warm runs take about a twentieth of
a second instead of six, and a network blip retries rather than being reported as bad
wording.

Two of the checks in detail.

```sh
python3 tools/check_scripts.py        # add --fix to renumber
```

Trimming a lesson means deleting blocks, and deleting a recall question leaves a hole in
wording the narrator reads aloud — "question four" followed by "question six." That
shipped twice before this check existed. It also verifies required sections, pause-marker
syntax, that every scene has its specific action, that `lessons.json` and the script files
agree, and that no audio has been committed — the hosting arrangement depends on that, and
`.gitignore` alone does not survive `git add -f` or an edited ignore rule.

The second covers the logic the catalog drives, which is the easiest thing to break
silently — a wrong interval shows up as a verse quietly never coming back.

```sh
node tools/test_app.js
```

`app.js` is browser code with no module system, so the test loads the file itself behind
stub globals and calls the real functions. Testing a copy of the logic would prove
nothing. It also accepts a path, which is how a suspected regression gets confirmed:
reintroduce the bug in a copy and check that the test actually fails on it.

It covers the two things `lessons.json` drives — the review schedule and the foundation
prayer — because both were once dead config: written in the file, never read by the code,
so editing them did nothing.

## Scripture accuracy

Every quoted line in every script is checked mechanically rather than by eye:

```sh
python3 tools/verify_scripture.py
```

That pulls the KJV from bible-api.com and asserts that every line beginning with `>`
appears verbatim — 456 checks across the twenty-four lessons, including the
phrase-practice fragments, which is where a dropped comma would otherwise hide. It also checks the verse
texts in `lessons.json`, where a typo matters more: that is the wording the app speaks
during review and drills for months. It exits nonzero on a mismatch, so it can gate a
commit. Run it before rendering audio.

James was verified on 2026-10-19, the Psalms on 2026-10-27, and Matthew 5-7 on
2026-10-29, all against bible-api.com's King James Version, which is public domain. KJV is used because it is public domain — safe to quote in a public repo and
in recordings with no permissions to clear. The World English Bible is a public-domain
modern-English alternative if the old wording proves hard to memorize; `translation` is a
per-lesson field, so lessons can differ.

## Running it locally

Opening `index.html` straight from Finder will not work — browsers block a local page
from reading `lessons.json`. Serve the folder instead:

```sh
cd ~/Projects/scripture-recall
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Deploying

Push to `main`. GitHub Pages serves the repo root, so `index.html` is the app. No build.

## Files

```
index.html          the app shell
app.css             styles
app.js              player, parser, scheduler, prayer register
lessons.json        the lesson index and the foundation prayer
scripts/            lesson scripts in Markdown — this is where writing happens
audio/              rendered MP3s, for background and locked-screen listening
tools/build_audio.py  renders a lesson script to MP3 with real silences, offline
tools/verify_scripture.py  checks every quoted line in every script against the KJV
tools/estimate_duration.py  predicts a lesson's runtime without rendering it
tools/test_app.js   tests the catalog-driven logic against the real app.js
tools/check_scripts.py  structural checks on the scripts and the lesson index
Scripture_Recall_Audio_Bible_System.md    the master plan
```
