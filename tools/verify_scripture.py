#!/usr/bin/env python3
"""Check every quoted Scripture line in the lesson scripts against the KJV.

The first item on the master plan's quality checklist is that verse wording and
references are accurate. This checks it mechanically instead of by eye: it
downloads the chapters from bible-api.com (KJV, public domain), then asserts
that every line starting with ">" in every script appears verbatim in the text.

    python3 tools/verify_scripture.py                 # all scripts
    python3 tools/verify_scripture.py scripts/SR_002_James_1_5_script.md

A quoted line may be a fragment (phrase practice) or span several verses, so the
test is substring containment against the whole chapter, not verse equality.
Exit status is nonzero if anything fails, so this can gate a commit.
"""

import glob
import json
import re
import sys
import urllib.request

BOOKS = {'james': (1, 5)}   # book -> (first chapter, last chapter) in use
CACHE = {}


def normalize(s):
    """Collapse whitespace and fold typographic punctuation to ASCII."""
    s = s.replace('’', "'").replace('‘', "'")
    s = s.replace('“', '"').replace('”', '"')
    s = s.replace('—', '--')
    return ' '.join(s.split())


def chapter_text(book, chapter):
    key = (book, chapter)
    if key in CACHE:
        return CACHE[key]
    url = 'https://bible-api.com/%s+%d?translation=kjv' % (book, chapter)
    with urllib.request.urlopen(url, timeout=30) as r:
        data = json.load(r)
    text = normalize(' '.join(v['text'] for v in data['verses']))
    CACHE[key] = text
    return text


def corpus():
    parts = []
    for book, (first, last) in BOOKS.items():
        for ch in range(first, last + 1):
            parts.append(chapter_text(book, ch))
    return ' '.join(parts)


def quoted_lines(path):
    out = []
    with open(path) as f:
        for n, line in enumerate(f, 1):
            line = line.rstrip('\n')
            if line.startswith('>'):
                text = line.lstrip('>').strip()
                if text and not text.startswith('**'):
                    out.append((n, text))
    return out


def main():
    paths = sys.argv[1:] or sorted(glob.glob('scripts/SR_*_script.md'))
    if not paths:
        sys.exit('No scripts found. Run this from the repository root.')

    print('Fetching KJV text from bible-api.com (public domain)...')
    try:
        text = corpus()
    except Exception as e:
        sys.exit('Could not reach bible-api.com: %s' % e)

    total = bad = 0
    for path in paths:
        lines = quoted_lines(path)
        total += len(lines)
        misses = [(n, q) for n, q in lines if normalize(q) not in text]
        bad += len(misses)
        mark = 'ok  ' if not misses else 'FAIL'
        print('%s %-42s %3d quoted lines' % (mark, path.split('/')[-1], len(lines)))
        for n, q in misses:
            print('       line %d does not match the KJV:' % n)
            print('       %s' % q)

    print('\n%d quoted lines checked, %d mismatched.' % (total, bad))
    if bad:
        print('Fix the wording above before rendering audio.')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
