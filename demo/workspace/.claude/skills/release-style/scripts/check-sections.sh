#!/bin/sh
# Usage: check-sections.sh "<draft release notes>"
# Exits 1 if the draft lacks a section the house style requires.
missing=0
for section in "Highlights" "Breaking changes" "Fixes"; do
  if printf '%s\n' "$1" | grep -qx "## $section"; then
    echo "ok       ## $section"
  else
    echo "MISSING  ## $section"
    missing=1
  fi
done
exit $missing
