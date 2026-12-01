#!/usr/bin/env bash
# Publish the rendered MP3s to the audio repository, which GitHub Pages serves.
#
#     tools/publish_audio.sh
#
# Audio is served from Pages rather than from a GitHub release because release
# assets are sent as `Content-Disposition: attachment` with
# `Content-Type: application/octet-stream` and no CORS header. Desktop browsers
# play that anyway; mobile Safari treats it as a download, so the app worked on
# a laptop and fell back to live speech on a phone.
#
# The audio repository is kept to a SINGLE commit. A re-render replaces every
# file, so keeping history would add ~180 MB each time and walk the repository
# toward GitHub's 1 GB guidance. The history is rebuilt and force-pushed
# instead. Nothing is lost: every file regenerates from the scripts.

set -euo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)/audio"
DEST="${SR_AUDIO_REPO:-$HOME/Projects/scripture-recall-audio}"
REMOTE="https://github.com/AlyBlak3/scripture-recall-audio"

[ -d "$DEST" ] || { echo "No audio repo at $DEST. Clone $REMOTE first."; exit 1; }

count=$(ls -1 "$SRC"/*.mp3 2>/dev/null | wc -l | tr -d ' ')
[ "$count" -gt 0 ] || { echo "No MP3s in $SRC. Render first."; exit 1; }

size=$(du -sh "$SRC" | cut -f1)
echo "Publishing $count files ($size) to $DEST"

# Replace rather than merge, so a renamed or dropped lesson does not linger.
rm -f "$DEST"/*.mp3
cp "$SRC"/*.mp3 "$DEST"/

cd "$DEST"
git checkout -q --orphan _fresh
git add -A
git commit -q -m "Lesson audio: $count files, rendered from the scripts"
git branch -q -D main 2>/dev/null || true
git branch -q -m main
git push -q --force -u origin main

echo "Pushed. Pages will rebuild in a minute or two."
echo "Verify:  curl -sI $REMOTE/... | grep -i content-type   # expect audio/mp3"
