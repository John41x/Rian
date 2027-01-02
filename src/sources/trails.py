"""The trails the app knows about."""

from __future__ import annotations

from dataclasses import dataclass

from .match import utm_epsg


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
    focus_way: int  # OpenStreetMap way id of the trail itself, drawn on top
    view: tuple[tuple[float, float], tuple[float, float]]  # opening (west, south), (east, north)

    @property
    def epsg(self) -> int:
        """The UTM zone the trail's distances are measured in."""
        west, south, east, north = self.bbox
        return utm_epsg((west + east) / 2, (south + north) / 2)


CATHEDRAL_ROCK = Trail(
    slug="cathedral-rock",
    name="Cathedral Rock",
    area="Sedona, Arizona",
    lat=34.8200,
    lon=-111.7932,
    # 5 km each way from the middle: the median lost hiker is found 2.8 km away.
    bbox=(-111.848, 34.775, -111.738, 34.865),
    creek_gauge="09504420",  # Oak Creek near Sedona, upstream of the trail
    links=(
        ("Reddit posts", "https://www.reddit.com/r/Sedona/search/?q=cathedral+rock&restrict_sr=1"),
        ("AllTrails", "https://www.alltrails.com/search?q=cathedral+rock+sedona"),
        ("HikeArizona", "https://hikearizona.com/"),
        ("Yavapai County Sheriff news", "https://www.ycsoaz.gov/News-Articles"),
        ("Coconino National Forest alerts", "https://www.fs.usda.gov/alerts/coconino/alerts-notices"),
        ("2014 lost hiker on Cathedral Rock",
         "https://sedona.biz/recent-search-and-rescue-incidents-cell-phones-a-critical-lifeline-"
         "but-those-rescued-otherwise-unprepared/"),
    ),
    focus_way=205239308,  # Cathedral Rock Trail, Forest Service 170
    view=((-111.7990, 34.8160), (-111.7840, 34.8270)),
)

TRAILS = {CATHEDRAL_ROCK.slug: CATHEDRAL_ROCK}
