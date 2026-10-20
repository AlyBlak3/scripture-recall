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

- **Spaced repetition.** Finishing a lesson schedules its verse for 1, 3, 7, 14, 30, 60,
  then 120 days out. Answering "needs work" moves it back a step so it returns sooner.
  The master plan's review schedule, handled automatically instead of in a CSV.
- **Quick review.** When verses come due, the app builds a review session on the spot —
  reference, real silence, then the answer. No script file needed.
- **Living prayer register.** Add a request and it is read in every lesson's closing
  prayer from then on. Nothing is ever closed, resolved, or reworded automatically; only
  you change a status. States: active, updated, answered, paused, closed.
- **Driving safety.** One big button. Nothing to read, type, or navigate. Silences are
  "answer out loud or in your head," never "close your eyes."

## The one real limitation

**Phone browsers stop speaking when the screen locks or you switch apps.** That is an
iOS/Android restriction on web speech, not a bug we can fix. For listening with the phone
in a pocket, you still want a real audio file.

The app supports that: drop an MP3 in `audio/` and point the lesson's `"audio"` field at
it. (Player support for the MP3 path is the next thing to build — the field is read but
not yet used.) Those MP3s can be generated later from the same scripts with a local
text-to-speech tool, exactly as the master plan describes — the scripts never change.

For now: keep the page open, phone on the dash or in a cupholder, screen awake. The app
asks for a screen wake-lock where the browser allows it.

## Scripture accuracy

James 1 was verified against bible-api.com's King James Version (public domain) on
2026-10-19. KJV is used because it is public domain — safe to quote in a public repo and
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
audio/              optional MP3s, for background listening later
Scripture_Recall_Audio_Bible_System.md    the master plan
```
