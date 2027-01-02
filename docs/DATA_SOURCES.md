# Data sources

Checked against Cathedral Rock, Sedona on 1 January 2027. Every source is fetched when a
trail is selected. One failing source never blocks the others.

## Used

| Source | What it gives | What came back | Refresh |
| --- | --- | --- | --- |
| [OpenStreetMap API](https://wiki.openstreetmap.org/wiki/API_v0.6) | Trails, including informal ones, peaks | 236 pieces: 224 trails (41 marked informal), 12 town walkways | daily |
| [Forest Service trails](https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_TrailNFSPublish_01/MapServer) | Official trails, numbers, allowed use | 27 records, including Cathedral Rock, number 170 | daily |
| [USGS 3DEP](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer) | Elevation, for slope and walking time | 10 m grid | once |
| [OpenStreetMap GPS traces](https://wiki.openstreetmap.org/wiki/API_v0.6#GPS_traces) | Where people really walk | 14,606 points after removing 8 faster pieces | weekly |
| [National Weather Service](https://www.weather.gov/documentation/services-web-api) | Hourly forecast and alerts | Flood Watch in force | 15 min |
| [USGS water](https://waterservices.usgs.gov/) | Creek flow | Oak Creek near Sedona, 36 cfs | 15 min |
| [NIFC fire perimeters](https://data-nifc.opendata.arcgis.com/) | Active wildfires | none nearby | hourly |
| Sunrise and sunset | Daylight left | calculated locally | live |
| [iNaturalist](https://api.inaturalist.org/v1/docs/) | Exact spots where someone stood off every mapped way | 143 spots from 2,892 accurate observations | weekly |
| [Wikimedia Commons](https://commons.wikimedia.org/wiki/Commons:API) | Located photos of landmarks | 50 files | weekly |

Attribution shown in the app: © OpenStreetMap contributors (ODbL), USDA Forest Service,
USGS, NOAA/NWS, NIFC, iNaturalist. Photos keep their own credit and licence.

## Off-trail visits

The species doesn't matter. An observation placed to within 15 m shows that a person
stood on that spot. The app keeps those more than 30 m from every mapped trail, walkway
and road, and merges one person's observations on one day within 50 m. It saves the
date, accuracy, link and point, not who it was.

**Spots are never joined with a line.** A point proves a person was there, not how they
got there. Obscured locations are left out, and if OpenStreetMap doesn't load, no spots
are shown because they can't be checked.

GPS track pieces with a median speed above 7 m/s are removed, to leave out cars and other
fast travel. Slow driving can still get through.

News isn't ingested: headlines are always behind a live search, so the team will log
incidents itself (T-03).

## Linked, not ingested

- **Reddit:** robots.txt disallows all automated access. Needs approved API use.
- **AllTrails:** the terms ban scraping.
- **HikeArizona:** returned 403 to an automated request.
- **Yavapai County Sheriff:** returned 403. Best first-hand source for rescue reports.
- **Coconino National Forest alerts:** returned 403. Check for closures by hand.

These open in the browser from the trail panel. We don't work around blocks.

## Worth adding later

- FCC coverage maps, for where a phone could have called from.
- Land cover (NLCD), for how hard off-trail ground is to cross.
- MapScore's real lost-person cases, to test the percentages.
