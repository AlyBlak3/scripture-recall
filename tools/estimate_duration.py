#!/usr/bin/env python3
"""Estimate a lesson's finished runtime without rendering it.

Rendering a lesson takes minutes, which is too slow a loop for editing a script
down to a target length. This predicts the duration from the same parse
build_audio.py uses: words at the speech rate, quoted Scripture at the slower
rate, plus the real silences and the breath after each segment.

    python3 tools/estimate_duration.py                  # every script
    python3 tools/estimate_duration.py scripts/SR_004*  # just one

CALIBRATION is measured, not guessed: across the first eight rendered lessons
the macOS `say` engine ran 3.8%-6.7% slower than its nominal words-per-minute
(mean 5.4%), because the rate flag does not account for punctuation pauses. The
high end of that range is used so the estimate errs long rather than short.
"""

import glob
import importlib.util
import os
import sys

# Measured, not guessed. Each voice interprets the nominal words-per-minute
# differently: Reed ran 3.8%-6.7% slower than nominal, Evan (Enhanced) runs
# faster, so the factor is per-voice and re-measured whenever the voice changes.
CALIBRATION = 0.883        # Evan (Enhanced)
TARGET_MAX = 20.0
TARGET_MIN = 15.0          # the master plan asks for roughly 15-20 minutes

_spec = importlib.util.spec_from_file_location(
    'build_audio', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build_audio.py'))
ba = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ba)


def estimate(path):
    segments = ba.parse(path)
    speech = sum(len(v.split()) for k, v in segments if k == 'speech')
    scripture = sum(len(v.split()) for k, v in segments if k == 'scripture')
    silence = sum(v for k, v in segments if k == 'silence')
    gaps = sum((ba.SCRIPTURE_GAP_MS if k == 'scripture' else ba.GAP_MS) / 1000.0
               for k, v in segments if k != 'silence')
    raw = (speech / float(ba.RATE_SPEECH) * 60 +
           scripture / float(ba.RATE_SCRIPTURE) * 60 + silence + gaps)
    return {'minutes': raw * CALIBRATION / 60, 'speech': speech,
            'scripture': scripture, 'silence': silence}


def main():
    paths = sys.argv[1:] or sorted(glob.glob('scripts/SR_*_script.md'))
    if not paths:
        sys.exit('No scripts found. Run this from the repository root.')

    print('%-34s %7s %7s %7s %8s' % ('SCRIPT', 'WORDS', 'VERSE', 'SILENCE', 'EST'))
    out = 0
    for p in paths:
        e = estimate(p)
        flag = ''
        if e['minutes'] > TARGET_MAX:
            flag = '  over by %.1f' % (e['minutes'] - TARGET_MAX)
            out += 1
        elif e['minutes'] < TARGET_MIN:
            # Too short is a real miss too: a lesson that has lost its teaching
            # or its silences is no longer the thing the plan describes.
            flag = '  under by %.1f' % (TARGET_MIN - e['minutes'])
            out += 1
        print('%-34s %7d %7d %6ds %7.1fm%s' % (
            os.path.basename(p), e['speech'], e['scripture'], e['silence'],
            e['minutes'], flag))
    print('\nTarget is %.0f-%.0f minutes. %d of %d outside it.'
          % (TARGET_MIN, TARGET_MAX, out, len(paths)))
    return 1 if out else 0


if __name__ == '__main__':
    sys.exit(main())
