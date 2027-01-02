# Rian: search map for lost hikers

When a hiker goes missing, rescuers need to know which trail to check next. Rian
gives a search team one shared map. Each stretch of trail carries a chance that the
hiker is there, and the numbers change as people search and evidence comes in.

It started with getting lost on Cathedral Rock in Sedona, so that is the first map.

## Who uses it

- **Rescuer** (Android phone): where am I going, and three things to say:
  heading there, area searched, found them. No forms, notes or photos.
- **Search leader** (laptop): what to search next, who is free, what changed.

These are two products on one service, not one layout at two sizes. The website is for
someone at a desk: large map, details side by side, mouse and keyboard. The phone app is
for someone on the trail: one hand, gloves, glare or darkness, little battery and often no
signal. They share the data, the map style and the wording, and nothing else has to match.
The website isn't designed for phones.

## Proof of concept: Cathedral Rock, Sedona

- Location: 34.8200, -111.7932, Yavapai County.
- Cathedral Rock Trail is official, Forest Service number 170: about 0.6 miles from the
  Back O' Beyond Road end up to the saddle.
- Informal paths run around it that the Forest Service doesn't list. In the area loaded
  on 1 January 2027, 64 OpenStreetMap trail pieces were on the official map and 160 were
  not. A team working only from the official map would miss them, so the two sources are
  always compared.

## The simulation rule

**The only simulated input is the GPS fix an Android device gives the app**: latitude,
longitude, altitude, accuracy, speed, bearing and time. A virtual phone replays a
route file and the app can't tell the difference.

Everything else is real or absent. If a source is down, the app says so. There are no
mock detections, sample alerts or placeholder photos. A camera only contributes if a
real photo was sent.

## How a search works

1. The leader picks a trail. Rian pulls the latest data for it.
2. The leader enters who is missing, and where and when they were last seen.
3. Each trail section gets a percentage and the reasons for it. Off-trail ground has
   its own figure.
4. Rescuers join with a code and pick up a section.
5. GPS tracks lower the chance on covered ground. It never reaches zero, because
   searchers miss people. Darkness, walking pace and how much of the area the track
   covered set how much it counts; the rescuer isn't asked. Covered ground slowly recovers because a hiker may still be moving.
6. Reports the leader logs, and camera photos, shift the numbers. Anything that doesn't fit the timeline
   is flagged for the leader.

## Architecture

- **Phone:** React Native (Expo), TypeScript, MapLibre. Records and shows the last
  known map without signal, then syncs.
- **Command map:** React and TypeScript, hosted on Amplify.
- **Service:** Python, FastAPI, Postgres with PostGIS. One service.
- **Sources:** one small module each. See [DATA_SOURCES.md](DATA_SOURCES.md).

## Design rules

The screen answers one question: **where do I look next?**

- The map fills the screen. The app has one bottom sheet, the website one side panel.
- One primary action per screen. At most three facts show before you expand anything.
- Touch targets are at least 48dp with 8dp between them; main actions are 64dp.
- Plain words: "Searched 20 min ago", not "POD 0.6".
- Colour is never the only signal. Official trails are solid, informal ones dashed.
- Every figure shows how old it is and where it came from.

### Look

| Token | Value | Used for |
| --- | --- | --- |
| `paper` | `#F7F4EE` | land, panels |
| `ink` | `#22262A` | text |
| `muted` | `#6A6F73` | secondary text |
| `line` | `#E4DED3` | dividers |
| `trail` | `#2F5D50` | official trails |
| `informal` | `#B4532A` | informal trails, dashed |
| `water` | `#8FB8C9` | creeks |
| `warn` | `#9A5B00` | warnings |
| `focus` | `#1F6FEB` | selection, your position |

Likelihood runs light to dark on one scale: `#FDE2B3`, `#F8A15A`, `#E0544B`,
`#9C2A5B`, `#4B1248`. It stays readable over green and brown terrain and in greyscale.

Type is Inter: 13, 15, 17 and 24 px. Spacing steps are 4, 8, 12, 16 and 24. Corners are
12 px. No gradients, glows, badges on badges, or all-caps labels.

### Built on

- [react-native-bottom-sheet](https://github.com/gorhom/react-native-bottom-sheet) (MIT)
- [react-native-reusables](https://github.com/founded-labs/react-native-reusables) (MIT), shadcn-style controls
- [maplibre-react-native](https://github.com/maplibre/maplibre-react-native) (MIT)
- [OpenFreeMap](https://github.com/hyperknot/openfreemap) base map, with our own trail, relief and contour layers
- [Android touch target guidance](https://support.google.com/accessibility/android/answer/7101858)

## Limits

- For practice searches only. The app says so.
- The percentages have to beat plain distance circles on real cases. If they don't, we
  use the circles and say so.
- No face recognition. Photos and locations are deleted after an exercise.
