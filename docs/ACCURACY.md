# How accurate are the percentages?

Tested on 2 January 2027 with 50 real lost hikers in Arizona from
[MapScore](https://github.com/ctwardy/mapscore). Each case was predicted using only the
others. Full numbers and method: [evaluation/results.md](../evaluation/results.md).

## What we found

- **Nothing we built clearly beats plain distance circles.** Five ideas were tried.
- **Walking time over the terrain did worse.** Hikers were found uphill 34 times and
  downhill 12, so a model that treats climbing as unlikely points the wrong way.
- **People are found near trails.** 44% were within 50 m of a mapped trail or road, which
  cover 20% of the ground. Adding this to the circles helped a little, but the gain could
  be chance.
- **The circles are honest.** Ground given a 50% chance held the hiker 46% of the time.
- **The median hiker was found 2.8 km from where they were last seen.** One short stretch of
  trail rarely deserves more than a few percent.

## What we decided

- The app uses circles, fitted to these cases, and says so.
- Close to where they were last seen, the fitted curve drops to nothing. That comes from its
  shape, not from the cases, so all ground within 640 m counts the same. It fits the cases
  no worse ([check](../evaluation/flat_middle.py): +0.04, from -0.01 to +0.13).
- Extra weight for ground near trails is one setting, off until there is better evidence.
- Ground out of reach in the time since they were last seen gets no chance.
- Ground outside the loaded map is always shown as its own figure.

## Limits

Fifty cases from one dry state can't show small gains. The cases don't record how long the
person had been missing, so the time limit is reasoned, not tested. More cases, ideally
from rescue teams' own records, would help most.
