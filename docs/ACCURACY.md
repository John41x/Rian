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

## Searched ground

Walking past someone doesn't always mean seeing them. How far a walk lowers the chance
beside it comes from [field tests](https://journalofsar.com/wp-content/uploads/2020/04/v4-7-Koester-POD-Syrotuck.pdf.pdf)
with searchers on foot and adult-sized targets that don't answer:

- A walk covers as much as a strip **64 m wide by day and 22 m in the dark**.
- Ground beside the path counts most and it falls off quickly with distance.
- Walking faster than 2 km/h counts for less, in proportion. The 2 km/h is our assumption.
- No ground drops below a tenth of its chance, however often it is walked. That cap is also
  our assumption: what hid someone once will hide them again.
- The chance taken from searched ground goes to everywhere else, beyond the map included.

The tests were not in Sedona's kind of country, and someone who can call out is easier to
find than this says. It also assumes the hiker stays put, so old searches may count too much.

## Sightings

A leader can mark a logged report as a sighting: maybe, probably or certainly the missing
hiker. We take those as 30%, 70% and 95%. The numbers are our assumption, not measured.

- Each sighting is treated as one possible new last-seen point, and the chances are the
  average over all of them, including that none was the hiker. A later true sighting
  replaces an earlier one.
- Ground walked before a sighting doesn't count against where they went afterwards.
- A sighting too far to have walked to in time (5 km/h in a straight line), or from before
  they were last seen, is marked and not counted.

## Limits

Fifty cases from one dry state can't show small gains. The cases don't record how long the
person had been missing, so the time limit is reasoned, not tested. More cases, ideally
from rescue teams' own records, would help most.
