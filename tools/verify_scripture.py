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
import os
import re
import sys
import urllib.request

# Chapters the lessons quote from. Psalms is listed chapter by chapter rather
# than as a range because the unit uses seven of its hundred and fifty.
BOOKS = {
    'james': [1, 2, 3, 4, 5],
    'psalms': [1, 19, 23, 46, 51, 103, 139],
    'matthew': [5, 6, 7],
}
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
    for book, chapters in BOOKS.items():
        for ch in chapters:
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


def catalog_verses():
    """The verse texts in lessons.json, which the app speaks during review.

    A typo here is worse than one in a script: the review session reads this
    text, and it is also what gets scheduled and drilled for months.
    """
    if not os.path.exists('lessons.json'):
        return []
    catalog = json.load(open('lessons.json'))
    out = []
    for lesson in catalog.get('lessons', []):
        for v in lesson.get('verses', []):
            out.append((lesson['id'], v.get('ref', '?'), v.get('text', '')))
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

    # Only check the index when checking everything; a single-file run is for
    # iterating on one script.
    if len(sys.argv) <= 1:
        verses = catalog_verses()
        misses = [(i, ref, t) for i, ref, t in verses if normalize(t) not in text]
        print('%s %-42s %3d verse texts' % ('ok  ' if not misses else 'FAIL',
                                            'lessons.json', len(verses)))
        for i, ref, t in misses:
            print('       %s (%s) does not match the KJV:' % (i, ref))
            print('       %s' % t)
        total += len(verses)
        bad += len(misses)

    print('\n%d quoted lines checked, %d mismatched.' % (total, bad))
    if bad:
        print('Fix the wording above before rendering audio.')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
