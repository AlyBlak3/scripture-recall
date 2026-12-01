#!/usr/bin/env python3
"""Structural checks on the lesson scripts and the lesson index.

    python3 tools/check_scripts.py          # report problems
    python3 tools/check_scripts.py --fix    # renumber questions and scenarios

Trimming a lesson means deleting blocks, and deleting a question leaves a hole
in wording the narrator reads aloud — "question four" followed by "question
six". That happened twice while editing, so it is checked here rather than
noticed by ear. Also verifies that the index and the script files agree, since
a lesson pointing at a missing file fails only at playback.
"""

import glob
import json
import os
import re
import subprocess
import sys

WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
         'ten', 'eleven', 'twelve']
REQUIRED = ['SCRIPTURE', 'ACTIVE RECALL', 'PRAYER MEMORIZATION',
            'CONTINUING PRAYER LIST', 'CLOSING PRAYER', 'FINAL RECALL']
# Review lessons drill earlier verses instead of teaching one, so they carry a
# different skeleton.
REVIEW_REQUIRED = ['PRAYER MEMORIZATION', 'CONTINUING PRAYER LIST',
                   'CLOSING PRAYER', 'FINAL RECALL']


def numbered(text, label):
    return re.compile(r'^' + label + r' (' + '|'.join(WORDS) + r')\b', re.M).findall(text)


def renumber(text, label):
    pat = re.compile(r'^' + label + r' (' + '|'.join(WORDS) + r')\b', re.M)
    found = pat.findall(text)
    want = iter(WORDS[:len(found)])
    return pat.sub(lambda m: label + ' ' + next(want), text)


def main():
    fix = '--fix' in sys.argv
    problems = []
    fixed = []

    paths = sorted(glob.glob('scripts/SR_*_script.md'))
    if not paths:
        sys.exit('No scripts found. Run this from the repository root.')

    for path in paths:
        name = os.path.basename(path)
        text = open(path).read()
        is_review = 'review' in name.lower()
        changed = False

        for label in ('Question', 'Scenario'):
            found = numbered(text, label)
            want = WORDS[:len(found)]
            if found and found != want:
                if fix:
                    text = renumber(text, label)
                    changed = True
                    fixed.append('%s: %s renumbered %s -> %s'
                                 % (name, label.lower() + 's', ','.join(found), ','.join(want)))
                else:
                    problems.append('%s: %s numbering is %s, should be %s'
                                    % (name, label.lower() + 's', ','.join(found), ','.join(want)))

        sections = re.findall(r'(?m)^## (.+)$', text)
        for need in (REVIEW_REQUIRED if is_review else REQUIRED):
            if not any(need in s for s in sections):
                problems.append('%s: missing a "%s" section' % (name, need))

        # A marker the parsers do not recognise is silently spoken aloud.
        for bad in re.findall(r'\[PAUSE[^\]]*\]', text):
            if not re.fullmatch(r'\[PAUSE: \d+s\]', bad):
                problems.append('%s: malformed pause marker %s' % (name, bad))

        if not is_review:
            scenes = len(re.findall(r'(?m)^Scene ', text))
            actions = text.count('One specific action today')
            if scenes and actions != scenes:
                problems.append('%s: %d scenes but %d specific actions'
                                % (name, scenes, actions))

        if changed:
            open(path, 'w').write(text)

    # Audio must never be committed. The whole hosting arrangement depends on
    # it: ~13 MB per lesson would be a gigabyte of permanent history and would
    # outgrow what Pages is meant to serve. .gitignore covers the normal case,
    # but `git add -f` and an edited ignore rule both get past it, and the
    # damage needs a history rewrite to undo.
    try:
        tracked = subprocess.run(['git', 'ls-files', '*.mp3', '*.wav', '*.m4a'],
                                 capture_output=True, text=True, timeout=30)
        for name in tracked.stdout.split():
            problems.append('%s is committed; audio belongs in a release, not git' % name)
    except Exception:
        pass        # Not a git checkout, or no git available: not a failure.

    # The index and the files on disk must agree.
    catalog = json.load(open('lessons.json'))
    listed = {l['script'] for l in catalog['lessons']}
    for l in catalog['lessons']:
        if not os.path.exists(l['script']):
            problems.append('lessons.json: %s points at a missing file %s' % (l['id'], l['script']))
        if l.get('audio') and '/' in l['audio']:
            problems.append('lessons.json: %s audio should be a bare file name, got %s'
                            % (l['id'], l['audio']))
    for path in paths:
        if path not in listed:
            problems.append('%s exists but is not in lessons.json' % path)

    for line in fixed:
        print('fixed  ' + line)
    for line in problems:
        print('PROBLEM ' + line)
    print('\n%d scripts checked, %d problems%s.'
          % (len(paths), len(problems), ', %d fixed' % len(fixed) if fixed else ''))
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
