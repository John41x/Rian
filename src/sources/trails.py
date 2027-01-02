"""The trails the app knows about."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Trail:
    slug: str
    name: str
    area: str
    lat: float
    lon: float
    bbox: tuple[float, float, float, float]  # west, south, east, north
    creek_gauge: str  # USGS site number
    links: tuple[tuple[str, str], ...]  # (label, url) pages to check by hand
    landmarks: tuple[str, ...]  # names a news headline about this trail would use
    region: str
    focus_way: int  # OpenStreetMap way id of the trail itself, drawn on top


CASTLE_ROCK = Trail(
    slug="castle-rock",
    name="Castle Rock",
    area="Sedona, Arizona",
    lat=34.7946,
    lon=-111.7702,
    bbox=(-111.790, 34.780, -111.745, 34.815),
    creek_gauge="09505350",  # Dry Beaver Creek near Rimrock
    links=(
        ("Reddit posts", "https://www.reddit.com/r/Sedona/search/?q=castle+rock&restrict_sr=1"),
        ("AllTrails", "https://www.alltrails.com/search?q=castle+rock+sedona"),
        ("HikeArizona", "https://hikearizona.com/"),
        ("Yavapai County Sheriff news", "https://www.ycsoaz.gov/News-Articles"),
        ("Coconino National Forest alerts", "https://www.fs.usda.gov/alerts/coconino/alerts-notices"),
        ("2011 rescue at Castle Rock", "https://www.greatsedonahikes.com/hikingdangers.html"),
    ),
    landmarks=("Castle Rock", "Bell Rock", "Courthouse Butte"),
    region="Sedona",
    focus_way=908553450,
)

TRAILS = {CASTLE_ROCK.slug: CASTLE_ROCK}
