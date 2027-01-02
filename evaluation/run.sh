#!/bin/sh
# Needs numpy, scipy, shapely, pillow. First: python fetch.py hikers && python fetch.py others
set -e
cd "$(dirname "$0")"
for group in hikers others; do
  python models.py $group
  python evaluate.py $group
done
