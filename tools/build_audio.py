#!/usr/bin/env python3
"""Render a Scripture Recall lesson script to a single MP3.

Uses the macOS `say` command, so it costs nothing and runs entirely offline —
no voice credits, no upload of prayer requests to any service. Silences marked
[PAUSE: Ns] become real silence in the file.

    python3 tools/build_audio.py scripts/SR_001_James_1_19_script.md
    python3 tools/build_audio.py scripts/SR_001_James_1_19_script.md --voice Reed
    python3 tools/build_audio.py --list-voices

An MP3 plays with the screen locked and the phone in a pocket, which the
in-browser speech cannot do. Build the file once, commit it to audio/, and
point the lesson's "audio" field at it.
"""

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile

# Rate in words per minute. Scripture is read more slowly than teaching.
#
# These are nominal: each voice interprets the rate differently. Reed and Evan
# differ by about 27% at the same setting, which changes a lesson's character,
# not just its length — this is a memorization program meant to be followed in
# a car, so the deliberate pace is the point. The numbers below are tuned for
# the Enhanced voices; SR_RATE_SCALE lets a render be measured without editing
# the file.
# 64 kbps mono at 22.05 kHz is transparent for narration — there is no music
# here — and a third smaller than 96k, which matters most on a phone over
# cellular, where the file is streamed before the first word plays.
BITRATE = os.environ.get('SR_BITRATE', '64k')
RATE_SCALE = float(os.environ.get('SR_RATE_SCALE', '1.0'))
RATE_SPEECH = int(168 * RATE_SCALE)
RATE_SCRIPTURE = int(142 * RATE_SCALE)
GAP_MS = 350          # breath between segments
SCRIPTURE_GAP_MS = 700

# Voices that exist on every Mac but are novelty or first-generation synthesis.
# Never auto-pick these; they are what makes the result sound robotic.
JUNK = {
    'albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos',
    'good news', 'jester', 'organ', 'superstar', 'trinoids', 'whisper',
    'wobble', 'zarvox', 'fred', 'junior', 'ralph', 'kathy', 'grandma',
    'grandpa', 'deranged', 'hysterical', 'princess', 'bruce', 'agnes',
    'victoria', 'vicki',
}

# Best-first preference for an American male narrator, matching the voice
# direction in the master plan. Enhanced/Premium downloads win outright.
PREFERRED = ['evan', 'nathan', 'tom', 'alex', 'aaron', 'reed', 'rocko', 'eddy', 'daniel']


def list_voices():
    out = subprocess.run(['say', '-v', '?'], capture_output=True, text=True).stdout
    voices = []
    for line in out.splitlines():
        m = re.match(r'^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#', line)
        if m:
            voices.append((m.group(1).strip(), m.group(2)))
    return voices


def pick_voice():
    voices = [v for v in list_voices() if v[1].startswith('en')]

    def usable(name):
        low = name.lower()
        return not any(j == low or low.startswith(j + ' ') or low.startswith(j + '(')
                       for j in JUNK)

    def find(pred):
        for name, lang in voices:
            if usable(name) and pred(name.lower(), lang):
                return name
        return None

    # 1. An Enhanced or Premium download beats everything else.
    hit = (find(lambda n, l: ('enhanced' in n or 'premium' in n) and l == 'en_US')
           or find(lambda n, l: 'enhanced' in n or 'premium' in n))
    if hit:
        return hit

    # 2. Preferred narrator names, American English first.
    for want in PREFERRED:
        hit = (find(lambda n, l, w=want: n.startswith(w) and l == 'en_US')
               or find(lambda n, l, w=want: n.startswith(w)))
        if hit:
            return hit

    # 3. Anything American that is not a novelty voice.
    return find(lambda n, l: l == 'en_US') or 'Samantha'


def parse(path):
    """Same four markers the web app understands."""
    raw = open(path, encoding='utf-8').read()
    raw = re.sub(r'<!--.*?-->', '', raw, flags=re.S)
    segments, buf, kind = [], [], 'speech'

    def flush():
        nonlocal buf, kind
        text = ' '.join(buf).strip()
        buf = []
        if text:
            segments.append((kind, text))
        kind = 'speech'

    for line in raw.splitlines():
        line = line.strip()
        if not line:
            flush(); continue
        if line.startswith('# ') or line.startswith('## '):
            flush(); continue
        m = re.match(r'^\[PAUSE:\s*(\d+)\s*s\]$', line, re.I)
        if m:
            flush(); segments.append(('silence', int(m.group(1)))); continue
        if re.match(r'^\[PRAYER LIST\]$', line, re.I):
            flush()
            segments.append(('speech',
                'The prayer list is read from your device during the lesson, '
                'and is not recorded into this audio file.'))
            continue
        if line.startswith('[') and line.endswith(']'):
            continue
        if re.match(r'^-\s+\w[\w ]*:', line) and not segments and not buf:
            continue
        if line.startswith('>'):
            if kind != 'scripture':
                flush(); kind = 'scripture'
            buf.append(line.lstrip('> ').strip())
            continue
        if kind == 'scripture':
            flush()
        buf.append(line)
    flush()
    return segments


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit('Failed: %s\n%s' % (' '.join(cmd[:3]), r.stderr.strip()))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('script', nargs='?')
    ap.add_argument('--voice')
    ap.add_argument('--out')
    ap.add_argument('--list-voices', action='store_true')
    args = ap.parse_args()

    if args.list_voices:
        print('%-34s %s' % ('VOICE', 'LANGUAGE'))
        for name, lang in list_voices():
            flag = '  <- junk, never auto-picked' if name.lower() in JUNK else ''
            good = '  *' if ('enhanced' in name.lower() or 'premium' in name.lower()) else ''
            print('%-34s %s%s%s' % (name, lang, good, flag))
        print('\nAuto-pick right now: %s' % pick_voice())
        print('Voices marked * are Enhanced/Premium downloads and sound far better.')
        return

    if not args.script:
        sys.exit('Give a script path, or --list-voices.')
    if not shutil.which('ffmpeg'):
        sys.exit('ffmpeg is required: brew install ffmpeg')

    voice = args.voice or pick_voice()
    segments = parse(args.script)
    base = os.path.splitext(os.path.basename(args.script))[0].replace('_script', '')
    out = args.out or os.path.join('audio', base + '.mp3')
    os.makedirs(os.path.dirname(out) or '.', exist_ok=True)

    spoken = sum(1 for k, _ in segments if k != 'silence')
    quiet = sum(v for k, v in segments if k == 'silence')
    print('Voice   : %s' % voice)
    print('Segments: %d spoken, %ds of real silence' % (spoken, quiet))

    tmp = tempfile.mkdtemp(prefix='sr-audio-')
    parts = []
    try:
        for i, (kind, value) in enumerate(segments):
            part = os.path.join(tmp, '%04d.wav' % i)
            if kind == 'silence':
                run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi',
                     '-i', 'anullsrc=r=22050:cl=mono', '-t', str(value),
                     '-c:a', 'pcm_s16le', part])
            else:
                rate = RATE_SCRIPTURE if kind == 'scripture' else RATE_SPEECH
                run(['say', '-v', voice, '-r', str(rate), '-o', part,
                     '--data-format=LEI16@22050', value])
                gap = SCRIPTURE_GAP_MS if kind == 'scripture' else GAP_MS
                g = os.path.join(tmp, '%04dg.wav' % i)
                run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi',
                     '-i', 'anullsrc=r=22050:cl=mono', '-t', str(gap / 1000.0),
                     '-c:a', 'pcm_s16le', g])
                parts.append(part)
                part = g
            parts.append(part)
            sys.stdout.write('\r  rendering %d/%d' % (i + 1, len(segments)))
            sys.stdout.flush()
        print()

        listfile = os.path.join(tmp, 'list.txt')
        with open(listfile, 'w') as f:
            for p in parts:
                f.write("file '%s'\n" % p.replace("'", "'\\''"))

        # Loudness-normalise to the spoken-word standard. Two reasons: voices
        # differ a lot in output level (Evan peaks ~4 dB hotter than Reed, with
        # only a fraction of a dB of headroom, and MP3 decoding can push
        # inter-sample peaks past full scale and distort on a phone speaker),
        # and it keeps every lesson at the same loudness so the listener is not
        # reaching for the volume between them. TP=-1.5 leaves real headroom.
        run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0',
             '-i', listfile, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
             '-codec:a', 'libmp3lame', '-b:a', BITRATE,
             '-ar', '22050', '-ac', '1', out])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    dur = subprocess.run(['ffprobe', '-v', 'error', '-show_entries',
                          'format=duration', '-of', 'csv=p=0', out],
                         capture_output=True, text=True).stdout.strip()
    mins = float(dur) / 60 if dur else 0
    size = os.path.getsize(out) / 1e6
    print('\nWrote %s  (%.1f min, %.1f MB)' % (out, mins, size))
    print('Now set this lesson\'s "audio" field in lessons.json to: %s' % out)


if __name__ == '__main__':
    main()
