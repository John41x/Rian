# Data sources

Checked against Cathedral Rock, Sedona on 1 January 2027. Every source is fetched when a
trail is selected. One failing source never blocks the others.

## Used

| Source | What it gives | What came back | Refresh |
| --- | --- | --- | --- |
| [OpenStreetMap API](https://wiki.openstreetmap.org/wiki/API_v0.6) | Trails, including informal ones, peaks | 236 pieces: 224 trails (41 marked informal), 12 town walkways | daily |
| [Forest Service trails](https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_TrailNFSPublish_01/MapServer) | Official trails, numbers, allowed use | 27 records, including Cathedral Rock, number 170 | daily |
| [USGS 3DEP](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer) | Elevation, for slope and walking time | 5 m grid | once |
| [OpenStreetMap GPS traces](https://wiki.openstreetmap.org/wiki/API_v0.6#GPS_traces) | Where people really walk | 14,606 points after removing 8 faster pieces | weekly |
| [National Weather Service](https://www.weather.gov/documentation/services-web-api) | Hourly forecast and alerts | Flood Watch in force | 15 min |
| [USGS water](https://waterservices.usgs.gov/) | Creek flow | Oak Creek near Sedona, 36 cfs | 15 min |
| [NIFC fire perimeters](https://data-nifc.opendata.arcgis.com/) | Active wildfires | none nearby | hourly |
| Sunrise and sunset | Daylight left | calculated locally | live |
| [Google News RSS](https://news.google.com/) | Recent rescue headlines, as links | None naming Cathedral Rock in five years; 8 around Sedona | hourly |
| [iNaturalist](https://api.inaturalist.org/v1/docs/) | Dated sightings, so recent foot traffic and wildlife | 5,539 within 2 km | daily |
| [Wikimedia Commons](https://commons.wikimedia.org/wiki/Commons:API) | Located photos of landmarks | 50 files | weekly |

Attribution shown in the app: © OpenStreetMap contributors (ODbL), USDA Forest Service,
USGS, NOAA/NWS, NIFC, iNaturalist. Photos keep their own credit and licence.

## Posts and reports

News and posts give background to the search leader. They **don't change the
percentages**: a headline is rarely precise about place or time. A person can turn a
report into a clue, with a location and a time.

Google News is searched twice: once for the trail's landmarks (up to five years back)
and once for Sedona hiker rescues (two years). A headline is kept only if its title names
the place and an incident. Google's feed is for personal, non-commercial use, so it must
be replaced before any commercial use.

GPS track pieces with a median speed above 7 m/s are removed, to leave out cars and other
fast travel. Slow driving can still get through.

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
